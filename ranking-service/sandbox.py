"""Run untrusted code in an E2B sandbox (D-56).

The same contract and limits as the app's lib/runner: one sandbox per call,
reused for every test case and killed when the call ends; internet access off;
5 s per test case enforced inside the sandbox by timeout(1); a hard sandbox
lifetime as a backstop; capped output. Keep LANGUAGE_COMMANDS and the limits
in step with lib/runner/policy.ts.

E2B_API_KEY is read from the environment and is never logged or returned.
Without it nothing is created, in any environment.
"""

import os
import random
import re
import time

ROOT = "/tmp/tacet"

TIME_LIMIT_SECONDS = 5
COMPILE_LIMIT_SECONDS = 30
MAX_OUTPUT_BYTES = 64 * 1024
# The largest file the compile step may write, compiler and linker together.
# Separate from MAX_OUTPUT_BYTES, which caps what a program prints: a linked
# Rust binary is about 11.6 MB, so a 1 MiB limit killed the linker with SIGXFSZ.
# Matches compileMaxFileBytes in lib/runner/policy.ts (#53).
COMPILE_MAX_FILE_BYTES = 256 * 1024 * 1024
MAX_CODE_BYTES = 64 * 1024
MAX_STDIN_BYTES = 32 * 1024
SANDBOX_BASE_SECONDS = 60
PER_CASE_SECONDS = 7
MAX_SANDBOX_SECONDS = 300
COMMAND_SLACK_SECONDS = 5
MAX_CREATE_ATTEMPTS = 5
RETRY_BASE_SECONDS = 1.0

LANGUAGE_COMMANDS = {
    "python": {"file": "main.py", "run": "python3 -I main.py"},
    "java": {
        "file": "Main.java",
        "compile": "javac -J-Xmx512m -encoding UTF-8 -d . Main.java",
        "run": "java -Xmx256m -Xss64m -XX:+UseSerialGC -cp . Main",
    },
    "c": {"file": "main.c", "compile": "gcc -O2 -std=gnu17 -o main main.c -lm", "run": "./main"},
    "cpp": {"file": "main.cpp", "compile": "g++ -O2 -std=gnu++17 -o main main.cpp", "run": "./main"},
    "rust": {"file": "main.rs", "compile": "rustc -O --edition 2021 -o main main.rs", "run": "./main"},
    "javascript": {
        "file": "main.js",
        "compile": "/opt/tacet/node/bin/node --check main.js",
        "run": "/opt/tacet/node/bin/node --max-old-space-size=256 main.js",
    },
    "typescript": {
        "file": "main.ts",
        "compile": "/opt/tacet/node/bin/node /opt/tacet/ts/node_modules/typescript/bin/tsc --target es2024 --module commonjs --types node --typeRoots /opt/tacet/ts/node_modules/@types main.ts",
        "run": "/opt/tacet/node/bin/node --max-old-space-size=256 main.js",
    },
    "go": {
        "file": "main.go",
        "compile": "env GOCACHE=/opt/tacet/gocache GOTOOLCHAIN=local GOPROXY=off CGO_ENABLED=0 /opt/tacet/go/bin/go build -o main main.go",
        "run": "./main",
    },
    "csharp": {
        "file": "Program.cs",
        "compile": "bash /opt/tacet/csharp/build.sh",
        "run": "env DOTNET_EnableWriteXorExecute=0 DOTNET_EnableDiagnostics=0 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 /opt/tacet/dotnet/dotnet out/main.dll",
    },
    "sql": {"file": "main.sql", "run": 'sqlite3 -batch -bail :memory: ".read main.sql"'},
}

_TEMPLATE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$")
_RETRYABLE = {"RateLimitException", "ServiceBusyException", "SandboxException", "TimeoutException"}
_UNAUTHORISED = {"AuthenticationException"}
_MISCONFIGURED = {"TemplateNotFoundException", "InvalidArgumentException", "NotFoundException"}


def _sleep(seconds: float) -> None:
    time.sleep(seconds)


def _create_sandbox(**options):
    from e2b import Sandbox

    return Sandbox.create(**options)


def _error(message: str) -> dict:
    return {"status": "error", "stdout": "", "stderr": message, "time": None, "memory": None}


def _sandbox_seconds(case_count: int) -> int:
    return min(MAX_SANDBOX_SECONDS, SANDBOX_BASE_SECONDS + case_count * PER_CASE_SECONDS)


def _case_script(run: str) -> str:
    blocks = MAX_OUTPUT_BYTES // 1024 + 1
    return "\n".join([
        "#!/bin/bash",
        "# case.sh <program-dir> <case-id>: one test case under the per-test limits.",
        f'dir="{ROOT}/$1"; id="$2"',
        'cd "$dir" || exit 2',
        "start=$(date +%s%N)",
        f'( ulimit -f {blocks}; ulimit -u 256; exec timeout -s KILL {TIME_LIMIT_SECONDS}s {run} ) '
        f'< "{ROOT}/cases/$id.in" > "{ROOT}/cases/$id.out" 2> "{ROOT}/cases/$id.err"',
        "code=$?",
        "end=$(date +%s%N)",
        'echo "$code $(( (end - start) / 1000000 ))"',
        "",
    ])


def _compile_script(compile_command: str) -> str:
    return "\n".join([
        "#!/bin/bash",
        "# compile.sh <program-dir>: compile one program under the compile limit.",
        f'cd "{ROOT}/$1" || exit 2',
        f"( ulimit -f {COMPILE_MAX_FILE_BYTES // 1024}; exec timeout -s KILL {COMPILE_LIMIT_SECONDS}s {compile_command} ) "
        "> compile.log 2>&1",
        "",
    ])


def _bounded(text) -> str:
    output = (text or "").rstrip()
    return output if len(output) <= MAX_OUTPUT_BYTES else output[:MAX_OUTPUT_BYTES] + "\n[output truncated]"


def _run_command(box, cmd: str, timeout: int):
    """A non-zero exit raises CommandExitException; its result is still the answer."""
    try:
        return box.commands.run(cmd, timeout=timeout)
    except Exception as error:  # noqa: BLE001 - re-raised unless it is an exit
        if isinstance(getattr(error, "exit_code", None), int):
            return error
        raise


def _create_with_retry(options: dict):
    for attempt in range(1, MAX_CREATE_ATTEMPTS + 1):
        try:
            return _create_sandbox(**options)
        except Exception as error:  # noqa: BLE001 - classified by name, never printed
            name = type(error).__name__
            if name in _UNAUTHORISED:
                raise _RunnerFailure("Code execution failed: E2B rejected the key (unauthorised).") from None
            if name in _MISCONFIGURED:
                raise _RunnerFailure("Code execution is misconfigured: check E2B_TEMPLATE.") from None
            if name not in _RETRYABLE or attempt == MAX_CREATE_ATTEMPTS:
                kind = "rate limited" if name == "RateLimitException" else "unavailable"
                raise _RunnerFailure(f"Code execution is {kind}: E2B did not start a sandbox. Try again shortly.") from None
            _sleep(RETRY_BASE_SECONDS * 2 ** (attempt - 1) + random.random() * 0.25)
    raise _RunnerFailure("Code execution is unavailable.")


class _RunnerFailure(Exception):
    pass


def run_cases_in_sandbox(code: str, language, inputs: list) -> list:
    """Run `code` once per input, all in one sandbox. One result per input, in order."""
    commands = LANGUAGE_COMMANDS.get(language) if isinstance(language, str) else None
    if commands is None:
        return [_error(f"Unsupported language for code execution: {str(language)[:32]!r}") for _ in inputs]
    if len(code.encode("utf-8")) > MAX_CODE_BYTES or any(len((value or "").encode("utf-8")) > MAX_STDIN_BYTES for value in inputs):
        return [_error("Sandbox input exceeds the configured limit.") for _ in inputs]
    api_key = (os.environ.get("E2B_API_KEY") or "").strip()
    if not api_key:
        return [_error("Code execution is not configured: E2B_API_KEY is not set.") for _ in inputs]
    template = (os.environ.get("E2B_TEMPLATE") or "").strip() or "tacet-runner"
    if not _TEMPLATE_NAME.match(template):
        return [_error("Code execution is misconfigured: check E2B_TEMPLATE.") for _ in inputs]
    if not inputs:
        return []

    try:
        box = _create_with_retry({
            "template": template,
            "api_key": api_key,
            "timeout": _sandbox_seconds(len(inputs)),
            # Student and generated code never reaches the internet.
            "allow_internet_access": False,
            "metadata": {"app": "tacet", "purpose": "reference"},
        })
    except _RunnerFailure as failure:
        return [_error(str(failure)) for _ in inputs]

    try:
        box.files.write(f"{ROOT}/p0/{commands['file']}", code)
        box.files.write(f"{ROOT}/case.sh", _case_script(commands["run"]))
        for index, value in enumerate(inputs):
            box.files.write(f"{ROOT}/cases/{index}.in", value or "")
        if commands.get("compile"):
            box.files.write(f"{ROOT}/compile.sh", _compile_script(commands["compile"]))
            compiled = _run_command(box, f"bash {ROOT}/compile.sh p0", COMPILE_LIMIT_SECONDS + COMMAND_SLACK_SECONDS)
            if compiled.exit_code != 0:
                log = _bounded(box.files.read(f"{ROOT}/p0/compile.log"))
                return [_error(f"Compilation error: {log}") for _ in inputs]

        results = []
        for index in range(len(inputs)):
            meta = _run_command(box, f"bash {ROOT}/case.sh p0 {index}", TIME_LIMIT_SECONDS + COMMAND_SLACK_SECONDS)
            fields = (meta.stdout or "").split()
            exit_code = int(fields[0]) if fields and fields[0].lstrip("-").isdigit() else None
            elapsed_ms = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else None
            stdout = _bounded(box.files.read(f"{ROOT}/cases/{index}.out"))
            stderr = _bounded(box.files.read(f"{ROOT}/cases/{index}.err"))
            timed_out = exit_code == 137 and elapsed_ms is not None and elapsed_ms >= TIME_LIMIT_SECONDS * 1000
            if timed_out:
                stderr = f"Time limit exceeded ({TIME_LIMIT_SECONDS} s)."
            elif exit_code == 153:
                stderr = "Output limit exceeded."
            status = "success" if exit_code == 0 and not stderr else "error"
            seconds = elapsed_ms / 1000 if elapsed_ms is not None else None
            results.append({"status": status, "stdout": stdout, "stderr": stderr, "time": seconds, "memory": None})
        return results
    except Exception:  # noqa: BLE001 - never echo provider text
        return [_error("Sandbox request failed.") for _ in inputs]
    finally:
        try:
            box.kill()
        except Exception:  # noqa: BLE001 - the lifetime backstop still ends it
            pass


def run_in_sandbox(code: str, language, stdin: str) -> dict:
    """One test case: the same as run_cases_in_sandbox with one input."""
    return run_cases_in_sandbox(code, language, [stdin or ""])[0]
