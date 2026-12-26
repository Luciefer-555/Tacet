import { randomUUID } from 'node:crypto';

import type { SandboxGate } from './gate';
import {
  commandsFor,
  isRunnerLanguage,
  isWorkspacePath,
  WORKSPACE_COMMANDS,
  RUNNER_LIMITS,
  RunnerError,
  sandboxTimeoutMs,
  type RunnerErrorKind,
  type Runner,
  type RunResult,
  type RunTestsRequest,
} from './policy';

/** The slice of the E2B sandbox this runner uses. The fake in scripts/runner.test.mjs implements the same. */
export interface SandboxHandle {
  files: {
    write(path: string, data: string, opts: RequestLimit): Promise<unknown>;
    read(path: string, opts: RequestLimit): Promise<string>;
  };
  commands: {
    run(cmd: string, opts: RequestLimit & { timeoutMs: number }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  };
  kill(opts: RequestLimit): Promise<unknown>;
}

/** How long one request to E2B may go unanswered. */
export interface RequestLimit {
  requestTimeoutMs: number;
}

export interface SandboxCreateOptions extends RequestLimit {
  template: string;
  timeoutMs: number;
  /** Always false. Typed as the literal so nothing can pass true. */
  allowInternetAccess: false;
  metadata: Record<string, string>;
}

export type CreateSandbox = (options: SandboxCreateOptions) => Promise<SandboxHandle>;

/** Kill whatever carries this metadata: a sandbox E2B made but never told us about. */
export type FindAndKill = (metadata: Record<string, string>) => Promise<void>;

export interface E2bRunnerOptions {
  apiKey: string;
  template: string;
  gate: SandboxGate;
  createSandbox?: CreateSandbox;
  findAndKill?: FindAndKill;
  /** RUNNER_LIMITS.requestTimeoutMs; tests shorten it. */
  requestTimeoutMs?: number;
  /** Creation attempts, the first included, when E2B is rate-limiting or briefly down. */
  maxCreateAttempts?: number;
  retryBaseMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const ROOT = '/tmp/tacet';
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The real E2B SDK, loaded only when a sandbox is actually created. */
function e2bSandboxFactory(apiKey: string): CreateSandbox {
  return async ({ template, timeoutMs, allowInternetAccess, metadata, requestTimeoutMs }) => {
    const { Sandbox } = await import('e2b');
    return Sandbox.create(template, { apiKey, timeoutMs, allowInternetAccess, metadata, requestTimeoutMs }) as unknown as SandboxHandle;
  };
}

function e2bFindAndKill(apiKey: string, requestTimeoutMs: number): FindAndKill {
  return async (metadata) => {
    const { Sandbox } = await import('e2b');
    const listed = Sandbox.list({ apiKey, requestTimeoutMs, query: { metadata } });
    for (const sandbox of await listed.nextItems()) await Sandbox.kill(sandbox.sandboxId, { apiKey, requestTimeoutMs });
  };
}

/**
 * `work`, or a TimeoutError once `ms` have passed. The SDK is given the same
 * limit; this holds even where it does not apply it. `late` receives a value
 * that arrives after we gave up, so that it can be cleaned away.
 */
function within<T>(ms: number, work: Promise<T>, late?: (value: T) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let gaveUp = false;
    const timer = setTimeout(() => {
      gaveUp = true;
      reject(Object.assign(new Error('E2B did not answer in time.'), { name: 'TimeoutError' }));
    }, ms);
    work.then(
      (value) => { clearTimeout(timer); if (gaveUp) late?.(value); else resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

/**
 * The SDK raises a plain SandboxError ("404: template '...' not found") when the
 * template was never built on the account. It is a setup mistake, not an outage,
 * so retrying it five times only delays the answer.
 */
function isMissingTemplate(error: unknown): boolean {
  const { name, message } = (error ?? {}) as { name?: unknown; message?: unknown };
  return (name === 'SandboxError' || name === 'NotFoundError') && /\b404\b[\s\S]*\btemplate\b/i.test(String(message ?? ''));
}

/** What kind of failure an SDK error is. Classified by name: the SDK's own classes set it. */
function classify(error: unknown): RunnerErrorKind {
  const name = (error as { name?: unknown })?.name;
  if (name === 'AuthenticationError') return 'unauthorized';
  if (isMissingTemplate(error)) return 'misconfigured';
  if (name === 'RateLimitError') return 'rate_limited';
  if (name === 'TemplateNotFoundError' || name === 'TemplateError' || name === 'NotFoundError' || name === 'InvalidArgumentError') {
    return 'misconfigured';
  }
  return 'unavailable';
}

/**
 * Log a runner failure for the operator. Only the kind and the error's class
 * name are written: an upstream message can echo the API key, a hostname or
 * the student's code, and none of those belong in a log.
 */
function logFailure(stage: string, kind: RunnerErrorKind, error: unknown): void {
  const name = String((error as { name?: unknown })?.name ?? 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 64);
  const hint = isMissingTemplate(error)
    ? '; the template is not on this E2B account, build it with scripts/e2b-template/build.mjs --allow (DEPLOY.md step 3)'
    : '';
  console.error(`[runner] E2B ${stage} failed: ${kind} (${name})${hint}`);
}

function caseScript(run: string, timeLimitMs: number): string {
  const seconds = (timeLimitMs / 1000).toString();
  // ulimit -f is in 1 KiB blocks in bash; one block over the cap lets the runner tell "at the cap" from "over it".
  const outputBlocks = Math.ceil(RUNNER_LIMITS.maxOutputBytes / 1024) + 1;
  return [
    '#!/bin/bash',
    '# case.sh <program-dir> <case-id>: one test case under the per-test limits.',
    `dir="${ROOT}/$1"; id="$2"`,
    'cd "$dir" || exit 2',
    'start=$(date +%s%N)',
    `( ulimit -f ${outputBlocks}; ulimit -u 256; exec timeout -s KILL ${seconds}s ${run} ) < "${ROOT}/cases/$id.in" > "${ROOT}/cases/$id.out" 2> "${ROOT}/cases/$id.err"`,
    'code=$?',
    'end=$(date +%s%N)',
    'echo "$code $(( (end - start) / 1000000 ))"',
    '',
  ].join('\n');
}

function compileScript(compile: string): string {
  const seconds = (RUNNER_LIMITS.compileTimeLimitMs / 1000).toString();
  return [
    '#!/bin/bash',
    '# compile.sh <program-dir>: compile one program under the compile limit.',
    `cd "${ROOT}/$1" || exit 2`,
    `( ulimit -f ${Math.ceil(RUNNER_LIMITS.compileMaxFileBytes / 1024)}; exec timeout -s KILL ${seconds}s ${compile} ) > compile.log 2>&1`,
    '',
  ].join('\n');
}

function capped(text: string): { text: string; over: boolean } {
  return text.length > RUNNER_LIMITS.maxOutputBytes
    ? { text: text.slice(0, RUNNER_LIMITS.maxOutputBytes), over: true }
    : { text, over: false };
}

/** A command that exits non-zero throws CommandExitError; its result is still the answer. */
async function runCommand(sandbox: SandboxHandle, cmd: string, timeoutMs: number, requestTimeoutMs: number) {
  try {
    // The SDK has its own deadline for the command; ours stands behind it.
    return await within(timeoutMs + requestTimeoutMs, sandbox.commands.run(cmd, { timeoutMs, requestTimeoutMs }));
  } catch (error) {
    const exit = error as { exitCode?: unknown; stdout?: unknown; stderr?: unknown };
    if (typeof exit?.exitCode === 'number') {
      return { exitCode: exit.exitCode, stdout: String(exit.stdout ?? ''), stderr: String(exit.stderr ?? '') };
    }
    throw error;
  }
}

/**
 * A file the program wrote, or nothing when it is not there (a program can
 * delete its own output). Any other failure to read is a lost sandbox and is
 * thrown: an empty string would be graded as the student's wrong answer.
 */
async function readOutput(sandbox: SandboxHandle, path: string, requestTimeoutMs: number): Promise<string> {
  try {
    return String(await within(requestTimeoutMs, sandbox.files.read(path, { requestTimeoutMs })));
  } catch (error) {
    if ((error as { name?: unknown })?.name === 'FileNotFoundError') return '';
    throw error;
  }
}

export function createE2bRunner({
  apiKey,
  template,
  gate,
  createSandbox = e2bSandboxFactory(apiKey),
  requestTimeoutMs = RUNNER_LIMITS.requestTimeoutMs,
  findAndKill = e2bFindAndKill(apiKey, requestTimeoutMs),
  maxCreateAttempts = 5,
  retryBaseMs = 1_000,
  now = Date.now,
  sleep = defaultSleep,
  random = Math.random,
}: E2bRunnerOptions): Runner {
  /** Always attempted, never waited on for longer than one request: the sandbox's own timeout is the backstop. */
  async function kill(sandbox: SandboxHandle): Promise<void> {
    await within(requestTimeoutMs, sandbox.kill({ requestTimeoutMs }))
      .catch((error) => logFailure('kill', classify(error), error));
  }

  const write = (sandbox: SandboxHandle, path: string, data: string) =>
    within(requestTimeoutMs, sandbox.files.write(path, data, { requestTimeoutMs }));

  async function createWithRetry(caseCount: number): Promise<SandboxHandle> {
    const deadline = now() + RUNNER_LIMITS.createBudgetMs;
    for (let attempt = 1; ; attempt++) {
      // Each try is marked, so that one we give up on can still be found and killed.
      const metadata = { app: 'tacet', purpose: 'grading', run: randomUUID() };
      try {
        return await within(
          requestTimeoutMs,
          createSandbox({ template, timeoutMs: sandboxTimeoutMs(caseCount), allowInternetAccess: false, metadata, requestTimeoutMs }),
          (sandbox) => { void kill(sandbox); },
        );
      } catch (error) {
        const kind = classify(error);
        logFailure('sandbox creation', kind, error);
        // E2B may have made the sandbox and only the answer got lost. Not waited on.
        if ((error as { name?: unknown })?.name === 'TimeoutError') {
          void findAndKill(metadata).catch((failed) => logFailure('cleanup', classify(failed), failed));
        }
        const retryable = kind === 'rate_limited' || kind === 'unavailable';
        // Exponential backoff with a little jitter, so a burst does not retry in lockstep.
        const delay = retryBaseMs * 2 ** (attempt - 1) + Math.floor(random() * 250);
        if (!retryable || attempt >= maxCreateAttempts || now() + delay + requestTimeoutMs > deadline) throw new RunnerError(kind);
        await sleep(delay);
      }
    }
  }

  return {
    async runTests({ language, programs, timeLimitMs = RUNNER_LIMITS.timeLimitMs }: RunTestsRequest): Promise<RunResult[]> {
      if (!isRunnerLanguage(language)) throw new RunnerError('unsupported_language');
      if (programs.length === 0) return [];
      const commands = commandsFor(language)!;
      for (const program of programs) {
        if (Buffer.byteLength(program.code, 'utf8') > RUNNER_LIMITS.maxCodeBytes) throw new RunnerError('input_too_large');
        if (Buffer.byteLength(program.stdin ?? '', 'utf8') > RUNNER_LIMITS.maxStdinBytes) throw new RunnerError('input_too_large');
        if (!program.files) continue;
        // A path is checked here, at the last step before it is written, whatever the caller already checked.
        const bytes = program.files.reduce((total, file) => total + Buffer.byteLength(file.content, 'utf8'), 0);
        if (!Object.hasOwn(WORKSPACE_COMMANDS, language) || program.files.length > RUNNER_LIMITS.maxFiles || bytes > RUNNER_LIMITS.maxFilesBytes ||
          !program.files.every((file) => isWorkspacePath(file.path) && file.path !== commands.file)) throw new RunnerError('input_too_large');
      }
      const limitMs = Math.min(Math.max(1_000, Math.floor(timeLimitMs)), RUNNER_LIMITS.timeLimitMs);

      // Identical code (every stdin/stdout case) is one program, compiled once.
      // A function-signature harness differs per case, so each gets its own directory.
      // A case with its own files gets its own directory too.
      const dirs: string[] = [];
      const dirByCode = new Map<string, string>();
      const sources: Array<[string, string]> = [];
      for (const [index, program] of programs.entries()) {
        const key = program.files ? `${index}\u0000` : program.code;
        if (!dirByCode.has(key)) {
          dirByCode.set(key, `p${dirByCode.size}`);
          if (!program.files) sources.push([program.code, dirByCode.get(key)!]);
        }
        dirs.push(dirByCode.get(key)!);
      }

      return gate.run(async () => {
        const sandbox = await createWithRetry(programs.length);
        try {
          await write(sandbox, `${ROOT}/case.sh`, caseScript(commands.run, limitMs));
          if (commands.compile) await write(sandbox, `${ROOT}/compile.sh`, compileScript(commands.compile));
          for (const [code, dir] of sources) await write(sandbox, `${ROOT}/${dir}/${commands.file}`, code);

          const compileFailures = new Map<string, RunResult>();
          if (commands.compile) {
            for (const dir of dirByCode.values()) {
              const compiled = await runCommand(sandbox, `bash ${ROOT}/compile.sh ${dir}`, RUNNER_LIMITS.compileTimeLimitMs + RUNNER_LIMITS.commandSlackMs, requestTimeoutMs);
              if (compiled.exitCode === 0) continue;
              const log = capped(await readOutput(sandbox, `${ROOT}/${dir}/compile.log`, requestTimeoutMs));
              const timedOut = compiled.exitCode === 137;
              compileFailures.set(dir, {
                stdout: '',
                stderr: timedOut ? 'Compilation took longer than the limit.' : log.text,
                exitCode: null,
                runtimeMs: null,
                timedOut: false,
                outputLimited: false,
                compileError: true,
              });
            }
          }

          const results: RunResult[] = [];
          for (const [index, program] of programs.entries()) {
            const failed = compileFailures.get(dirs[index]);
            if (failed) { results.push(failed); continue; }
            await write(sandbox, `${ROOT}/cases/${index}.in`, program.stdin ?? '');
            if (program.files) {
              // Written only now, so a later case's check script is not on disk while this one runs.
              for (const file of program.files) await write(sandbox, `${ROOT}/${dirs[index]}/${file.path}`, file.content);
              await write(sandbox, `${ROOT}/${dirs[index]}/${commands.file}`, program.code);
            }
            // A case with its own files leaves nothing behind for the next one to read.
            const removeFiles = async () => {
              if (program.files) await runCommand(sandbox, `rm -rf ${ROOT}/${dirs[index]}`, RUNNER_LIMITS.commandSlackMs, requestTimeoutMs);
            };
            let meta: { exitCode: number; stdout: string };
            try {
              meta = await runCommand(sandbox, `bash ${ROOT}/case.sh ${dirs[index]} ${index}`, limitMs + RUNNER_LIMITS.commandSlackMs, requestTimeoutMs);
            } catch (error) {
              // The SDK's own deadline passed, so the in-sandbox limit did not fire. That is the
              // program's doing only if the sandbox still answers; a dead one throws here instead.
              if ((error as { name?: unknown })?.name === 'TimeoutError') {
                await runCommand(sandbox, 'true', RUNNER_LIMITS.commandSlackMs, requestTimeoutMs);
                results.push({ stdout: '', stderr: '', exitCode: null, runtimeMs: null, timedOut: true, outputLimited: false, compileError: false });
                await removeFiles();
                continue;
              }
              throw error;
            }
            const [codeText, msText] = meta.stdout.trim().split(/\s+/);
            // case.sh always prints the outcome. Without it, a script that was killed is the
            // program's own crash, and one that "succeeded" lost its answer on the way back.
            if (!codeText && meta.exitCode === 0) throw new Error('The outcome of a test case was lost.');
            const exitCode = !codeText ? meta.exitCode : Number.isInteger(Number(codeText)) ? Number(codeText) : null;
            const runtimeMs = Number.isFinite(Number(msText)) ? Number(msText) : null;
            const out = capped(await readOutput(sandbox, `${ROOT}/cases/${index}.out`, requestTimeoutMs));
            const err = capped(await readOutput(sandbox, `${ROOT}/cases/${index}.err`, requestTimeoutMs));
            // timeout(1) reports a SIGKILL as 137; it is a time-out only when the limit was actually reached.
            const timedOut = Boolean(codeText) && exitCode === 137 && (runtimeMs === null || runtimeMs >= limitMs - 50);
            // 153 is SIGXFSZ: the program hit the output file-size limit.
            const outputLimited = exitCode === 153 || out.over || err.over;
            results.push({ stdout: out.text, stderr: err.text, exitCode, runtimeMs, timedOut, outputLimited, compileError: false });
            await removeFiles();
          }
          return results;
        } catch (error) {
          if (error instanceof RunnerError) throw error;
          const kind = classify(error);
          logFailure('command', kind, error);
          throw new RunnerError(kind === 'rate_limited' ? 'rate_limited' : kind === 'unauthorized' ? 'unauthorized' : 'unavailable');
        } finally {
          // Always, even after a failure: a sandbox left alive bills until its timeout.
          await kill(sandbox);
        }
      });
    },
  };
}
