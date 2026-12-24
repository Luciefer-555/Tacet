/**
 * Run every pilot problem through the real E2B runner as a student submission.
 *
 *   node --import ./scripts/register-loader.mjs --experimental-strip-types \
 *     scripts/problem-sweep.mjs [--env .env.local] [--out results.json] [--only slug,slug]
 *
 * Each problem (each stage, for a staged one) is graded three times with
 * `gradeCodeAgainstProblem`, the function Submit uses: the reference solution
 * (must pass every case), the starter (must not), and the lazy wrong solution
 * (must not). The same programs are then run on this machine and compared case
 * by case. Database problems never reach E2B; only their reference query is
 * checked, locally.
 *
 * Reads E2B_API_KEY and E2B_TEMPLATE from the env file and nothing else, so no
 * database or email setting in that file can be used by accident. Output holds
 * case numbers and verdicts only, never inputs or expected outputs.
 */

import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PARALLEL = 4;
const COST_CAP_USD = 0.5;
/** E2B list price for the tacet-runner shape, 2 vCPU and 1 GiB (e2b.dev/pricing, 2026-12-22). */
const USD_PER_SECOND = 0.000028 + 0.0000045;
/** RUNNER_LIMITS.maxSandboxLifetimeMs: the most one sandbox can bill. */
const WORST_SANDBOX_SECONDS = 300;

export const ROLES = ['reference', 'starter', 'lazy'];

export function summarise(results) {
  const index = results.findIndex((result) => !result.passed);
  return {
    passed: results.filter((result) => result.passed).length,
    total: results.length,
    allPassed: results.length > 0 && index === -1,
    firstFail: index === -1 ? null : { index, hidden: results[index].hidden, verdict: results[index].verdict },
  };
}

export function roleOk(role, summary) {
  return role === 'reference' ? summary.allPassed : summary.total > 0 && !summary.allPassed;
}

export function differingCases(sandbox, localPassed) {
  return sandbox.map((result, i) => (result.passed === localPassed[i] ? -1 : i)).filter((i) => i !== -1);
}

/** Counts finished and in-flight sandboxes, so the cap holds before the money is spent. */
export function createBudget({ capUsd, usdPerSecond, reserveSeconds }) {
  let seconds = 0;
  let inFlight = 0;
  return {
    start() {
      if ((seconds + (inFlight + 1) * reserveSeconds) * usdPerSecond > capUsd) {
        throw new Error(`cost cap: another sandbox could take the estimate past $${capUsd}`);
      }
      inFlight += 1;
      return (elapsedSeconds) => { inFlight -= 1; seconds += elapsedSeconds; };
    },
    spentUsd: () => seconds * usdPerSecond,
    seconds: () => seconds,
  };
}

/**
 * The results file, rewritten after every row, so a tripped cost cap or a crash
 * keeps what was already paid for. `complete` turns true only at the end. The
 * write goes through a temporary file: a crash mid-write leaves the old one.
 */
export function createResultFile(path, totals) {
  const units = [];
  const database = [];
  let complete = false;
  const save = () => {
    writeFileSync(`${path}.tmp`, JSON.stringify({ complete, ...totals(), units, database }, null, 1));
    renameSync(`${path}.tmp`, path);
  };
  save();
  return {
    unit: (row) => { units.push(row); save(); },
    database: (row) => { database.push(row); save(); },
    finish: () => { complete = true; save(); },
  };
}

/** Grade the jobs, at most `parallel` at once, saving each row as it arrives. */
export async function gradeAll(jobs, gradeOne, file, parallel) {
  const { mapWithConcurrency } = await import('../lib/concurrency.ts');
  await mapWithConcurrency(jobs, parallel, async (job) => file.unit(await gradeOne(job)));
}

/** One entry per gradable unit: the problem, or each of its stages. */
export function gradableJobs(slug, raw) {
  if (raw.problemFormat === 'database') return [];
  const units = raw.stages?.length ? raw.stages : [raw];
  return units.map((unit, i) => {
    const language = unit.referenceLanguage ?? raw.referenceLanguage;
    const meta = raw.stages?.length ? raw.library?.stages?.[i] : raw.library;
    return {
      slug,
      stage: raw.stages?.length ? i + 1 : null,
      language,
      problem: { testCases: unit.testCases },
      sources: {
        reference: unit.referenceSolution,
        starter: unit.starterCode?.[language] ?? raw.starterCode?.[language] ?? null,
        lazy: meta?.lazySolution ?? null,
      },
    };
  });
}

/** Per-case pass or fail on this machine, or null when there is no local toolchain. */
async function runLocally(language, code, cases) {
  const { runPython } = await import('./problem-library/checks.mjs');
  const { outputMatches } = await import('./seed-open-problems/verifyReference.mjs');
  const passed = (run, testCase) => run.status === 0 && outputMatches(run.stdout, testCase.expectedOutput);
  if (language === 'python') {
    const out = [];
    for (const testCase of cases) out.push(passed(await runPython(code, testCase.input), testCase));
    return out;
  }
  if (language === 'rust') {
    const { RUSTC, withRustProgram } = await import('./problem-library/rust.mjs');
    if (!RUSTC) return null;
    try {
      return withRustProgram(code, (run) => cases.map((testCase) => passed(run(testCase.input), testCase)));
    } catch (error) {
      // A program that does not compile fails every case, as it does in the sandbox.
      if (String(error.message).startsWith('rustc failed')) return cases.map(() => false);
      throw error;
    }
  }
  return null;
}

function loadKey(envFile) {
  for (const [, name, value] of readFileSync(envFile, 'utf8').matchAll(/^(E2B_API_KEY|E2B_TEMPLATE)=(.*?)\r?$/gm)) {
    process.env[name] = value.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  if (!process.env.E2B_API_KEY) throw new Error('E2B_API_KEY is not set in the env file.');
}

async function main(argv) {
  const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
  loadKey(resolve(option('--env', '.env.local')));
  process.env.E2B_MAX_SANDBOXES = String(PARALLEL);
  // The seam would answer in place of E2B; this sweep must reach the real runner.
  delete process.env.TACET_TEST_RUNNER_URL;
  // The grading module's imports insist on these at load time. Grading a case
  // connects to neither database, and the placeholders point nowhere real.
  Object.assign(process.env, {
    MONGODB_URI: 'mongodb://127.0.0.1:1/sweep-placeholder',
    NEO4J_URI: 'bolt://127.0.0.1:1',
    NEO4J_USER: 'sweep-placeholder',
    NEO4J_PASSWORD: 'sweep-placeholder',
    JWT_SECRET: 'sweep-placeholder-not-a-secret-000000000000',
  });

  const { gradeCodeAgainstProblem } = await import('../lib/submissionGrading.ts');
  const { runTests } = await import('../lib/runner/index.ts');
  const { verifyDbSeedReference } = await import('./seed-open-problems/verifyDbReference.mjs');

  const dir = resolve('problems', 'pilot');
  const only = option('--only', null)?.split(',');
  const problems = readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => ({ slug: file.slice(0, -5), raw: JSON.parse(readFileSync(join(dir, file), 'utf8')) }))
    .filter((problem) => !only || only.includes(problem.slug));

  const budget = createBudget({ capUsd: COST_CAP_USD, usdPerSecond: USD_PER_SECOND, reserveSeconds: WORST_SANDBOX_SECONDS });
  const jobs = problems.flatMap(({ slug, raw }) => gradableJobs(slug, raw).flatMap((unit) => ROLES.map((role) => ({ ...unit, role }))));

  const out = resolve(option('--out', 'problem-sweep.json'));
  const file = createResultFile(out, () => ({ problems: problems.length, sandboxSeconds: budget.seconds(), estimatedUsd: budget.spentUsd() }));
  let done = 0;
  const gradeOne = async (job) => {
    const { slug, stage, role, language } = job;
    const code = job.sources[role];
    const row = { slug, stage, role, language };
    if (code == null) return { ...row, missing: true };
    const started = Date.now();
    let settle = null;
    const run = async (request) => {
      settle = budget.start();
      const at = Date.now();
      try {
        return await runTests(request);
      } finally {
        settle((Date.now() - at) / 1000);
      }
    };
    try {
      const graded = await gradeCodeAgainstProblem(job.problem, code, language, { run });
      row.seconds = (Date.now() - started) / 1000;
      Object.assign(row, summarise(graded.testResults));
      row.ok = roleOk(role, row);
      const local = await runLocally(language, code, job.problem.testCases);
      row.differs = local ? differingCases(graded.testResults, local) : null;
    } catch (error) {
      if (error?.name !== 'RunnerError') throw error;
      row.runnerError = error.kind;
      row.seconds = (Date.now() - started) / 1000;
    }
    console.log(`${++done}/${jobs.length} ${slug}${stage ? ` s${stage}` : ''} ${role} ${row.runnerError ?? (row.ok ? 'ok' : 'NOT OK')} ${row.seconds.toFixed(1)}s $${budget.spentUsd().toFixed(4)}`);
    return row;
  };
  await gradeAll(jobs, gradeOne, file, PARALLEL);

  for (const { slug, raw } of problems.filter((problem) => problem.raw.problemFormat === 'database')) {
    const at = Date.now();
    const outcome = await verifyDbSeedReference(raw, { env: {} });
    file.database({ slug, language: raw.dbType, verified: outcome.verified, reason: outcome.reason, seconds: (Date.now() - at) / 1000 });
    console.log(`${slug} ${raw.dbType} reference ${outcome.verified ? 'ok' : 'NOT OK'}`);
  }

  file.finish();
  console.log(`sandbox seconds ${budget.seconds().toFixed(0)}, estimated $${budget.spentUsd().toFixed(4)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // The app's own imports may leave handles open; the work is done when main returns.
  main(process.argv.slice(2)).then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1); });
}
