/**
 * The code runner: the only way the app executes untrusted code.
 *
 *   runCode(language, code, stdin, timeLimitMs)  one program, one input
 *   runTests({ language, programs, timeLimitMs }) one sandbox, many cases
 *
 * Both return { stdout, stderr, exitCode, runtimeMs, timedOut, ... } per case
 * (RunResult in ./policy). Today the runner is E2B (./e2b); swapping it means
 * writing another Runner, nothing else. Server-only: it reads E2B_API_KEY,
 * which must never reach a client bundle or a log.
 */
import { createE2bRunner } from './e2b';
import { createSandboxGate, type SandboxGate } from './gate';
import { RunnerError, RUNNER_LIMITS, type Runner, type RunResult, type RunTestsRequest } from './policy';
import { createHttpRunner, testRunnerUrl } from './testRunner';

export * from './policy';

type Env = Record<string, string | undefined>;

const DEFAULT_TEMPLATE = 'tacet-runner';
const TEMPLATE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}(:[a-z0-9_.-]{1,64})?$/;

function boundedInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

/**
 * E2B_TEMPLATE (default tacet-runner), E2B_MAX_SANDBOXES (1-20, default 8: the
 * free plan allows about 10 at once), E2B_QUEUE_MAX (requests that may wait,
 * 1-1000, default 100) and E2B_CREATE_INTERVAL_MS (spacing between creations,
 * 0-10000, default 1000: the free plan allows about one a second).
 */
export function runnerSettings(env: Env) {
  const template = env.E2B_TEMPLATE?.trim();
  return {
    template: template && TEMPLATE_NAME.test(template) ? template : DEFAULT_TEMPLATE,
    maxConcurrent: boundedInt(env.E2B_MAX_SANDBOXES, 8, 1, 20),
    maxWaiting: boundedInt(env.E2B_QUEUE_MAX, 100, 1, 1000),
    minIntervalMs: boundedInt(env.E2B_CREATE_INTERVAL_MS, 1000, 0, 10_000),
  };
}

/** Throws, naming the variable and nothing else, when E2B_API_KEY is missing. */
export function requireE2bApiKey(env: Env): string {
  const key = env.E2B_API_KEY?.trim();
  if (!key) throw new Error('Code execution is not configured: E2B_API_KEY is not set.');
  return key;
}

let gate: SandboxGate | null = null;

/** The runner this environment uses. The gate is per process, so it is shared across calls. */
export function runnerFromEnv(env: Env): Runner {
  const seam = testRunnerUrl(env);
  if (seam) return createHttpRunner(seam);
  const apiKey = requireE2bApiKey(env);
  const settings = runnerSettings(env);
  gate ??= createSandboxGate(settings);
  return createE2bRunner({ apiKey, template: settings.template, gate });
}

function currentRunner(): Runner {
  try {
    return runnerFromEnv(process.env);
  } catch {
    // Startup validation (lib/env.ts) already failed loudly; a request that gets here is told plainly.
    console.error('[runner] E2B_API_KEY is not set; refusing to execute code.');
    throw new RunnerError('misconfigured');
  }
}

export async function runCodeWith(runner: Runner, language: string, code: string, stdin = '', timeLimitMs: number = RUNNER_LIMITS.timeLimitMs): Promise<RunResult> {
  const [result] = await runner.runTests({ language, programs: [{ code, stdin }], timeLimitMs });
  return result;
}

/** Run one program on one input in a fresh sandbox. */
export function runCode(language: string, code: string, stdin = '', timeLimitMs: number = RUNNER_LIMITS.timeLimitMs): Promise<RunResult> {
  return runCodeWith(currentRunner(), language, code, stdin, timeLimitMs);
}

/** Run every case of a submission in one sandbox, which is killed afterwards. */
export function runTests(request: RunTestsRequest): Promise<RunResult[]> {
  return currentRunner().runTests(request);
}
