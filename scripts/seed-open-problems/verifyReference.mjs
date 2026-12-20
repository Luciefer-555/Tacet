/**
 * Runs a seed problem's reference solution against its own test cases.
 *
 * AGENTS rule 5: never trust a stated expected output — execute the solution.
 * An authored problem whose answer key is wrong is worse than a missing
 * problem: a student solves it correctly, the grader marks them down, and
 * nobody finds out until the ranking is already wrong.
 *
 * Python runs here, in a child process, because the pilot's Python problems
 * are stdlib-only and a local run needs no sandbox and no network. Any other
 * language runs in one E2B sandbox through lib/runner, and with no
 * E2B_API_KEY the answer is "unverifiable" — never "verified".
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EXECUTION_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 256 * 1024;

/**
 * Languages this machine can execute directly. `-I` is isolated mode: no
 * site-packages and no imports from the working directory, which keeps a
 * reference solution stdlib-only — the pure-Python rule problems follow.
 */
export const LOCAL_RUNNERS = {
  python: {
    fileName: 'solution.py',
    command: (env) => env.TACET_PYTHON || 'python',
    args: (file) => ['-I', file],
  },
};

export function localRunnerFor(language) {
  return LOCAL_RUNNERS[language] ?? null;
}

/**
 * The grader's comparison, exactly: trailing whitespace is forgiven and
 * nothing else is. Keep this in step with `gradeCodeAgainstProblem` in
 * lib/submissionGrading.ts, or a reference that passes here can fail live.
 */
export function outputMatches(actual, expected) {
  return String(actual ?? '').trimEnd() === String(expected ?? '').trimEnd();
}

function runLocally(runner, env, code, stdin) {
  const dir = mkdtempSync(join(tmpdir(), 'tacet-reference-'));
  try {
    const file = join(dir, runner.fileName);
    writeFileSync(file, code, 'utf8');
    const result = spawnSync(runner.command(env), runner.args(file), {
      input: stdin ?? '',
      encoding: 'utf8',
      timeout: EXECUTION_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      cwd: dir,
    });
    if (result.error) return { output: '', failure: result.error.message };
    // The sandbox runs Linux, where a print ends the line with LF. A local Windows
    // interpreter writes CRLF, so without this every multi-line case would look
    // like a wrong answer while every single-line case passed.
    const stdout = (result.stdout ?? '').split('\r\n').join('\n');
    if (result.status !== 0) return { output: stdout, failure: `exit ${result.status}: ${(result.stderr ?? '').trim().split('\n').pop() ?? ''}` };
    return { output: stdout, failure: null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Every case in one sandbox, judged the way the grader judges a submission. */
async function runInSandbox(run, language, code, cases) {
  try {
    const results = await run({ language, programs: cases.map((testCase) => ({ code, stdin: testCase.input ?? '' })) });
    return results.map((result) => {
      if (result.compileError) return { output: '', failure: `compile error: ${(result.stderr || '').trim().split('\n')[0] ?? ''}` };
      if (result.timedOut) return { output: result.stdout ?? '', failure: 'time limit exceeded' };
      if (result.outputLimited) return { output: result.stdout ?? '', failure: 'output limit exceeded' };
      if (result.exitCode !== 0) return { output: result.stdout ?? '', failure: `exit ${result.exitCode}: ${(result.stderr || '').trim().split('\n').pop() ?? ''}` };
      return { output: result.stdout ?? '', failure: null };
    });
  } catch (error) {
    // A runner error carries only a fixed, safe message; nothing else is reported.
    const failure = error?.name === 'RunnerError' ? `runner ${error.kind}` : 'runner failed';
    return cases.map(() => ({ output: '', failure }));
  }
}

async function defaultRun(env) {
  const { runnerFromEnv } = await import('../../lib/runner/index.ts');
  return (request) => runnerFromEnv(env).runTests(request);
}

/**
 * Verify one validated seed problem.
 *
 * The report names the case by index and says whether it was hidden, and for a
 * hidden case carries no input, no expected output and no actual output —
 * a verification log that prints answer keys is an answer key (AGENTS rule 4).
 */
export async function verifySeedReference(problem, { env = process.env, run } = {}) {
  if (problem.stages?.length) {
    const results = [];
    const failures = [];
    let unverifiable = false;
    for (const [stageIndex, stage] of problem.stages.entries()) {
      const verification = await verifySeedReference(stage, { env, run });
      if (!verification.verified) failures.push(`Stage ${stageIndex + 1} failed verification.`);
      unverifiable ||= verification.unverifiable;
      for (const result of verification.results) results.push({ ...result, stageIndex, caseIndex: result.index, index: results.length });
    }
    return { verified: failures.length === 0, unverifiable, reason: failures.length ? failures.join(' ') : null, results };
  }
  const language = problem.referenceLanguage;
  const code = problem.referenceSolution;
  const cases = problem.testCases ?? [];

  if (!code || !language) {
    return { verified: false, unverifiable: true, reason: 'No reference solution to run.', results: [] };
  }

  const runner = localRunnerFor(language);
  if (!runner && !env.E2B_API_KEY?.trim()) {
    return {
      verified: false,
      unverifiable: true,
      reason: `No local runner for ${language}; set E2B_API_KEY to verify it.`,
      results: [],
    };
  }

  const runs = runner
    ? cases.map((testCase) => runLocally(runner, env, code, testCase.input))
    : await runInSandbox(run ?? await defaultRun(env), language, code, cases);
  const results = [];
  for (const [index, testCase] of cases.entries()) {
    const outcome = runs[index];
    const passed = outcome.failure === null && outputMatches(outcome.output, testCase.expectedOutput);
    const hidden = testCase.hidden === true;
    results.push(
      hidden
        ? { index, hidden, passed, failure: outcome.failure }
        : {
            index,
            hidden,
            passed,
            failure: outcome.failure,
            input: testCase.input,
            expectedOutput: testCase.expectedOutput,
            actualOutput: outcome.output.trimEnd(),
          },
    );
  }

  return {
    verified: results.length > 0 && results.every((result) => result.passed),
    unverifiable: false,
    reason: null,
    results,
  };
}
