/**
 * Pure rules for the code runner: limits, per-language commands, verdicts and
 * the runner's error type. No SDK and no network imports, so it is safe to load
 * anywhere, including unit tests. Every sandbox call lives in lib/runner/e2b.ts.
 */

import type { Verdict } from '../judgeVerdict';

export const RUNNER_LIMITS = Object.freeze({
  /** Wall-clock limit for one test case, enforced inside the sandbox. */
  timeLimitMs: 5_000,
  /** Wall-clock limit for one compile, enforced inside the sandbox. */
  compileTimeLimitMs: 30_000,
  /** stdout and stderr are each capped at this many bytes. */
  maxOutputBytes: 64 * 1024,
  /**
   * The largest file a compile step may write, for the compiler and linker
   * together. Separate from maxOutputBytes, which caps what a student's program
   * prints. A linked Rust binary is about 11.6 MB and its intermediate files
   * are larger, so 1 MiB killed the linker with SIGXFSZ. 256 MiB is over twenty
   * times the binary, and still bounded: the compile has a 30 s limit and the
   * sandbox disk has about 10 GB free.
   */
  compileMaxFileBytes: 256 * 1024 * 1024,
  /** Source code a submission may send. */
  maxCodeBytes: 64 * 1024,
  /** stdin a test case may send. */
  maxStdinBytes: 32 * 1024,
  /** Files written beside one case (D-77): the student's and the read-only ones. */
  maxFiles: 20,
  maxFilesBytes: 512 * 1024,
  /** A sandbox's fixed allowance: start-up, writing files and compiling. */
  sandboxBaseMs: 60_000,
  /** Added to the sandbox allowance for every test case. */
  perCaseAllowanceMs: 7_000,
  /** The hard backstop: no sandbox lives longer than this, whatever it runs. */
  maxSandboxLifetimeMs: 300_000,
  /** How much longer than its in-sandbox limit one command may take before the SDK gives up on it. */
  commandSlackMs: 5_000,
  /**
   * How long one request to E2B may go unanswered: creating a sandbox, writing
   * or reading a file, killing it. The SDK's own default is 60 s.
   */
  requestTimeoutMs: 10_000,
  /**
   * All creation attempts and the waits between them. A retry starts only when
   * it can still finish inside this, so a hung E2B is answered well within it.
   */
  createBudgetMs: 30_000,
});

/**
 * The sandbox's own timeout. E2B kills the sandbox when it expires, so a hung
 * sandbox cannot run (or bill) past this even if the app crashes before its
 * `finally` kills it.
 */
export function sandboxTimeoutMs(caseCount: number): number {
  const cases = Math.max(1, Math.floor(caseCount) || 1);
  return Math.min(RUNNER_LIMITS.maxSandboxLifetimeMs, RUNNER_LIMITS.sandboxBaseMs + cases * RUNNER_LIMITS.perCaseAllowanceMs);
}

export interface LanguageCommands {
  /** Source file name inside the program directory. */
  file: string;
  /** Compile command, run inside the program directory. */
  compile?: string;
  /** Run command, run inside the program directory with the case's stdin. */
  run: string;
}

/**
 * How each language is built and run inside the `tacet-runner` template
 * (see scripts/e2b-template/). Python runs isolated (-I) and grading stays
 * stdlib-only. SQL is SQLite: the program is the script, stdin is unused.
 */
export const LANGUAGE_COMMANDS: Readonly<Record<string, LanguageCommands>> = Object.freeze({
  python: { file: 'main.py', run: 'python3 -I main.py' },
  java: {
    file: 'Main.java',
    compile: 'javac -J-Xmx512m -encoding UTF-8 -d . Main.java',
    run: 'java -Xmx256m -Xss64m -XX:+UseSerialGC -cp . Main',
  },
  c: { file: 'main.c', compile: 'gcc -O2 -std=gnu17 -o main main.c -lm', run: './main' },
  cpp: { file: 'main.cpp', compile: 'g++ -O2 -std=gnu++17 -o main main.cpp', run: './main' },
  rust: { file: 'main.rs', compile: 'rustc -O --edition 2021 -o main main.rs', run: './main' },
  // The next four run from /opt/tacet by absolute path: the base image has its own
  // older node on PATH. JavaScript's compile step is a syntax check, so a typo is a
  // compile error. .NET's write-xor-execute maps a huge file, which the output
  // file-size limit kills, so it is off.
  javascript: {
    file: 'main.js',
    compile: '/opt/tacet/node/bin/node --check main.js',
    run: '/opt/tacet/node/bin/node --max-old-space-size=256 main.js',
  },
  typescript: {
    file: 'main.ts',
    compile: '/opt/tacet/node/bin/node /opt/tacet/ts/node_modules/typescript/bin/tsc --target es2024 --module commonjs --types node --typeRoots /opt/tacet/ts/node_modules/@types main.ts',
    run: '/opt/tacet/node/bin/node --max-old-space-size=256 main.js',
  },
  go: {
    file: 'main.go',
    compile: 'env GOCACHE=/opt/tacet/gocache GOTOOLCHAIN=local GOPROXY=off CGO_ENABLED=0 /opt/tacet/go/bin/go build -o main main.go',
    run: './main',
  },
  csharp: {
    file: 'Program.cs',
    compile: 'bash /opt/tacet/csharp/build.sh',
    run: 'env DOTNET_EnableWriteXorExecute=0 DOTNET_EnableDiagnostics=0 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 /opt/tacet/dotnet/dotnet out/main.dll',
  },
  sql: { file: 'main.sql', run: 'sqlite3 -batch -bail :memory: ".read main.sql"' },
});

/**
 * How a multi-file challenge is run (D-77). The program is the company's check
 * script, or for data science the student's one file, written beside the other
 * files. Only the app runs these, never the ranking service.
 */
export const WORKSPACE_COMMANDS: Readonly<Record<string, LanguageCommands>> = Object.freeze({
  python_project: { file: 'tacet_check.py', run: 'python3 -B -s tacet_check.py' },
  javascript_project: { file: 'tacet_check.js', run: '/opt/tacet/node/bin/node --max-old-space-size=256 tacet_check.js' },
  shell_check: { file: 'tacet_check.sh', run: 'bash tacet_check.sh' },
  python_data: { file: 'solution.py', run: '/opt/tacet/datascience/bin/python -B -s solution.py' },
});

export function commandsFor(language: string): LanguageCommands | undefined {
  return Object.hasOwn(LANGUAGE_COMMANDS, language) ? LANGUAGE_COMMANDS[language]
    : Object.hasOwn(WORKSPACE_COMMANDS, language) ? WORKSPACE_COMMANDS[language] : undefined;
}

export function isRunnerLanguage(language: unknown): language is string {
  return typeof language === 'string' && commandsFor(language) !== undefined;
}

/**
 * A file name that can only land inside the case's own folder: relative, no
 * part starting with a dot (so no "." or ".."), and none named like a checker.
 */
export function isWorkspacePath(path: unknown): boolean {
  if (typeof path !== 'string') return false;
  const parts = path.split('/');
  return parts.length <= 4 && parts.every((part) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(part) && !part.startsWith('tacet_'));
}

/** One test case's outcome. Every field is always present. */
export interface RunResult {
  stdout: string;
  stderr: string;
  /** The program's exit code; null when it never ran (compile error) or the runner lost it. */
  exitCode: number | null;
  runtimeMs: number | null;
  timedOut: boolean;
  /** The program wrote more than RUNNER_LIMITS.maxOutputBytes to stdout or stderr. */
  outputLimited: boolean;
  /** The program did not compile; stderr holds the compiler's output. */
  compileError: boolean;
}

export interface RunProgram {
  code: string;
  stdin: string;
  /** Written beside the program for this case only. Workspace runners only. */
  files?: Array<{ path: string; content: string }>;
}

export interface RunTestsRequest {
  language: string;
  /** One entry per test case. Identical code is compiled once. */
  programs: RunProgram[];
  timeLimitMs?: number;
}

/** The one interface every runner implements, so the E2B runner can be swapped. */
export interface Runner {
  runTests(request: RunTestsRequest): Promise<RunResult[]>;
}

export type RunnerErrorKind =
  | 'busy'
  | 'rate_limited'
  | 'unavailable'
  | 'unauthorized'
  | 'misconfigured'
  | 'unsupported_language'
  | 'input_too_large';

const RUNNER_ERROR_MESSAGES: Record<RunnerErrorKind, string> = {
  busy: 'The code runner is busy. Try again in a few seconds.',
  rate_limited: 'The code runner is handling a burst of submissions. Try again in a few seconds.',
  unavailable: 'The code runner is unavailable right now. Nothing was graded and nothing was used up; you can try again in a minute.',
  unauthorized: 'The code runner is not set up correctly. Nothing was graded; tell your mentor.',
  misconfigured: 'The code runner is not set up correctly. Nothing was graded; tell your mentor.',
  unsupported_language: 'This language cannot be run.',
  input_too_large: 'The code or a test input is larger than the runner accepts.',
};

/**
 * A failure of the runner itself, never of the student's code. Its message is
 * fixed per kind and safe to show; the cause is never copied in, because an
 * upstream message can echo a key or a hostname.
 */
export class RunnerError extends Error {
  readonly kind: RunnerErrorKind;
  constructor(kind: RunnerErrorKind) {
    super(RUNNER_ERROR_MESSAGES[kind]);
    this.name = 'RunnerError';
    this.kind = kind;
  }
}

/** Busy and rate-limited mean "wait and retry": the work was not graded and is safe to resend. */
export function isRetryableRunnerError(error: unknown): boolean {
  return error instanceof RunnerError && (error.kind === 'busy' || error.kind === 'rate_limited');
}

/** The HTTP answer for a runner failure: 503 with a code the editor recognises, 400 for bad input. */
export function runnerErrorBody(error: RunnerError): { status: number; body: { success: false; code: string; error: string }; retryAfter?: string } {
  if (error.kind === 'unsupported_language' || error.kind === 'input_too_large') {
    return { status: 400, body: { success: false, code: 'RUNNER_REJECTED', error: error.message } };
  }
  if (isRetryableRunnerError(error)) {
    return { status: 503, body: { success: false, code: 'EXECUTION_BUSY', error: error.message }, retryAfter: '5' };
  }
  return { status: 503, body: { success: false, code: 'RUNNER_UNAVAILABLE', error: error.message }, retryAfter: '30' };
}

/** Trailing whitespace is forgiven, nothing else. */
export function outputsMatch(actual: string, expected: string | null | undefined): boolean {
  return actual.trimEnd() === String(expected ?? '').trimEnd();
}

/** Output as the editor shows it: trailing whitespace trimmed, a marker when it was cut. */
export function displayOutput(result: RunResult): string {
  const text = result.stdout.trimEnd();
  return result.outputLimited ? `${text}\n[output truncated]` : text;
}

/**
 * The verdict for one case. Only a clean run whose output matches passes: a
 * time-out, a crash or an output flood never does, whatever it printed.
 */
export function runVerdict(result: RunResult, outputMatches: boolean): Verdict {
  if (result.compileError) return 'compilation_error';
  if (result.timedOut) return 'time_limit_exceeded';
  if (result.outputLimited) return 'output_limit_exceeded';
  if (result.exitCode === null) return 'execution_error';
  if (result.exitCode !== 0) return 'runtime_error';
  return outputMatches ? 'passed' : 'wrong_answer';
}
