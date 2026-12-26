"""The ranking service's code runner: reference solutions run in E2B (D-56).

A fake sandbox stands in for E2B, so nothing here creates a real sandbox or
needs a key. It interprets the two scripts the runner writes, which is enough
to check the limits, the one-sandbox-per-call rule and every failure path.
"""

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agents
import sandbox


class FakeExit(Exception):
    """Shaped like e2b.CommandExitException: a non-zero exit raises."""

    def __init__(self, exit_code, stdout="", stderr=""):
        super().__init__("exit")
        self.exit_code = exit_code
        self.stdout = stdout
        self.stderr = stderr


class Done:
    def __init__(self, stdout=""):
        self.exit_code = 0
        self.stdout = stdout
        self.stderr = ""


class FakeFiles:
    def __init__(self):
        self.store = {}

    def write(self, path, data):
        self.store[path] = data

    def read(self, path):
        return self.store.get(path, "")


class FakeCommands:
    def __init__(self, box):
        self.box = box
        self.calls = []

    def run(self, cmd, timeout=None):
        self.calls.append((cmd, timeout))
        files = self.box.files.store
        parts = cmd.split()
        program_dir = parts[2]
        source = next(value for key, value in files.items() if key.startswith(f"{sandbox.ROOT}/{program_dir}/"))
        if parts[1].endswith("compile.sh"):
            if "COMPILE_FAIL" in source:
                files[f"{sandbox.ROOT}/{program_dir}/compile.log"] = "error: expected ;"
                raise FakeExit(1)
            return Done()
        case_id = parts[3]
        stdin = files.get(f"{sandbox.ROOT}/cases/{case_id}.in", "")
        if "LOOP" in source:
            return Done("137 5004\n")
        if "CRASH" in source:
            files[f"{sandbox.ROOT}/cases/{case_id}.err"] = "Traceback: boom"
            return Done("1 12\n")
        files[f"{sandbox.ROOT}/cases/{case_id}.out"] = stdin[::-1] + "\n"
        return Done("0 12\n")


class FakeSandbox:
    def __init__(self):
        self.files = FakeFiles()
        self.commands = FakeCommands(self)
        self.killed = False

    def kill(self):
        self.killed = True


def install_fake(monkeypatch, failures=()):
    """Every created sandbox, and the options it was created with."""
    created = []
    pending = list(failures)

    def fake_create(**options):
        if pending:
            raise pending.pop(0)
        box = FakeSandbox()
        created.append((options, box))
        return box

    monkeypatch.setenv("E2B_API_KEY", "test-only-e2b-key")
    monkeypatch.delenv("E2B_TEMPLATE", raising=False)
    monkeypatch.setattr(sandbox, "_create_sandbox", fake_create)
    monkeypatch.setattr(sandbox, "_sleep", lambda seconds: None)
    return created


def test_every_sandbox_is_created_with_internet_access_off(monkeypatch):
    created = install_fake(monkeypatch)
    assert agents.run_in_sandbox("print(1)", "python", "abc")["status"] == "success"
    options, box = created[0]
    assert options["allow_internet_access"] is False
    assert options["template"] == "tacet-runner"
    assert options["api_key"] == "test-only-e2b-key"
    assert 0 < options["timeout"] <= 300, "a hard lifetime backstop, in seconds"
    assert box.killed, "the sandbox is killed when the run ends"


def test_each_test_case_is_limited_inside_the_sandbox(monkeypatch):
    created = install_fake(monkeypatch)
    agents.run_in_sandbox("print(1)", "python", "")
    script = created[0][1].files.store[f"{sandbox.ROOT}/case.sh"]
    assert "timeout -s KILL 5s" in script
    assert "ulimit -f" in script
    assert "python3 -I main.py" in script


def test_all_cases_share_one_sandbox_and_keep_their_order(monkeypatch):
    created = install_fake(monkeypatch)
    results = sandbox.run_cases_in_sandbox("print(1)", "python", ["ab", "cd", "ef"])
    assert len(created) == 1
    assert [result["stdout"] for result in results] == ["ba", "dc", "fe"]
    assert all(result["status"] == "success" for result in results)
    assert created[0][1].killed


def test_a_compiled_language_compiles_once_then_runs(monkeypatch):
    created = install_fake(monkeypatch)
    results = sandbox.run_cases_in_sandbox("fn main() {}", "rust", ["x", "y"])
    commands = [cmd for cmd, _ in created[0][1].commands.calls]
    assert sum("compile.sh" in cmd for cmd in commands) == 1
    assert "rustc -O --edition 2021" in created[0][1].files.store[f"{sandbox.ROOT}/compile.sh"]
    assert [result["status"] for result in results] == ["success", "success"]


def test_a_compile_error_fails_every_case_with_the_compiler_output(monkeypatch):
    install_fake(monkeypatch)
    results = sandbox.run_cases_in_sandbox("COMPILE_FAIL", "c", ["1", "2"])
    assert [result["status"] for result in results] == ["error", "error"]
    assert "expected ;" in results[0]["stderr"]


def test_a_timeout_and_a_crash_are_errors(monkeypatch):
    install_fake(monkeypatch)
    timed_out = agents.run_in_sandbox("LOOP", "python", "")
    assert timed_out["status"] == "error"
    assert "Time limit exceeded" in timed_out["stderr"]
    crashed = agents.run_in_sandbox("CRASH", "python", "")
    assert crashed["status"] == "error"
    assert "boom" in crashed["stderr"]


def test_without_a_key_nothing_is_created_in_any_environment(monkeypatch):
    created = install_fake(monkeypatch)
    monkeypatch.delenv("E2B_API_KEY", raising=False)
    for node_env in ("development", "test", "production"):
        monkeypatch.setenv("NODE_ENV", node_env)
        result = agents.run_in_sandbox("print(1)", "python", "")
        assert result["status"] == "error"
        assert "E2B_API_KEY" in result["stderr"]
    assert created == []


def test_an_unmapped_language_is_refused_and_never_run_as_python(monkeypatch):
    created = install_fake(monkeypatch)
    for language in ("kotlin", "ruby", "", "Python", None, "__class__"):
        result = agents.run_in_sandbox("print('ok')", language, "")
        assert result["status"] == "error", language
        assert "Unsupported language" in result["stderr"], language
    assert created == []


def test_oversized_code_or_input_is_refused_before_a_sandbox_exists(monkeypatch):
    created = install_fake(monkeypatch)
    assert agents.run_in_sandbox("x" * (64 * 1024 + 1), "python", "")["status"] == "error"
    assert agents.run_in_sandbox("print(1)", "python", "x" * (32 * 1024 + 1))["status"] == "error"
    assert created == []


def test_a_rate_limit_is_retried_with_backoff_then_runs(monkeypatch):
    class RateLimitException(Exception):
        pass

    waits = []
    created = install_fake(monkeypatch, failures=[RateLimitException("slow down"), RateLimitException("slow down")])
    monkeypatch.setattr(sandbox, "_sleep", waits.append)
    assert agents.run_in_sandbox("print(1)", "python", "ab")["status"] == "success"
    assert len(created) == 1
    assert len(waits) == 2 and waits[1] > waits[0], "backoff grows"


def test_e2b_down_or_unauthorised_is_a_clear_error_that_never_carries_the_key(monkeypatch):
    class AuthenticationException(Exception):
        pass

    class SandboxException(Exception):
        pass

    for failure, expected in (
        (AuthenticationException("bad key test-only-e2b-key"), "unauthorised"),
        (SandboxException("test-only-e2b-key down"), "unavailable"),
    ):
        install_fake(monkeypatch, failures=[failure] * 10)
        result = agents.run_in_sandbox("print(1)", "python", "")
        assert result["status"] == "error"
        assert expected in result["stderr"]
        assert "test-only-e2b-key" not in result["stderr"]


def test_the_sandbox_is_killed_even_when_a_command_fails(monkeypatch):
    created = install_fake(monkeypatch)
    original_create = sandbox._create_sandbox

    def broken(cmd, timeout=None):
        raise RuntimeError("connection reset")

    def create_broken(**options):
        box = original_create(**options)
        box.commands.run = broken
        return box

    monkeypatch.setattr(sandbox, "_create_sandbox", create_broken)
    result = agents.run_in_sandbox("print(1)", "python", "")
    assert result["status"] == "error"
    assert created[0][1].killed


def test_the_ranking_service_has_no_judge0_left():
    for name in ("agents.py", "sandbox.py"):
        source = (Path(__file__).resolve().parents[1] / name).read_text(encoding="utf-8").lower()
        assert "judge0" not in source, name


def test_the_compile_step_may_write_a_linked_rust_binary_and_run_limits_are_unchanged(monkeypatch):
    # The same fix as the app runner (#53): the compile step shared a 1 MiB
    # file-size limit, so rustc's linker died with SIGXFSZ on an ~11.6 MB
    # binary ("linking with `cc` failed" in the live check).
    created = install_fake(monkeypatch)
    sandbox.run_cases_in_sandbox("fn main() {}", "rust", ["x"])
    files = created[0][1].files.store
    compile_blocks = int(re.search(r"ulimit -f (\d+)", files[f"{sandbox.ROOT}/compile.sh"]).group(1))
    run_blocks = int(re.search(r"ulimit -f (\d+)", files[f"{sandbox.ROOT}/case.sh"]).group(1))
    assert compile_blocks * 1024 == sandbox.COMPILE_MAX_FILE_BYTES == 256 * 1024 * 1024
    assert run_blocks == sandbox.MAX_OUTPUT_BYTES // 1024 + 1, "the run step still catches an output flood"
    assert sandbox.MAX_OUTPUT_BYTES == 64 * 1024
    assert "ulimit -u 256" in files[f"{sandbox.ROOT}/case.sh"]


def test_the_compile_file_limit_matches_the_app_runner():
    policy = (Path(__file__).resolve().parents[2] / "lib" / "runner" / "policy.ts").read_text(encoding="utf-8")
    assert "compileMaxFileBytes: 256 * 1024 * 1024" in policy
