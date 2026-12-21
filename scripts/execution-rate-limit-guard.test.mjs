import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

/**
 * Every route that runs student or author code must also take a per-user rate
 * limit.
 *
 * The runner slot pool and the SQL/Mongo sandbox bound how much runs *at once*.
 * Neither bounds how often one account can ask. Without a per-user limit, a
 * single student holding down Run can keep the pool saturated and every other
 * student in the lab sees 503s during a timed test — the pool does its job and
 * the pilot still falls over.
 *
 * `lib/rateLimitMode.ts` turns these limiters off under test by default, so a
 * missing call is invisible in the suite unless something checks for it. That is
 * what this test is for.
 */

const API_ROOT = resolve(process.cwd(), 'app', 'api');

/** Anything that reaches the sandbox or the code runner. */
const EXECUTES = [
  /\bgradeSqlQuery\s*\(/,
  /\bgradeMongoQuery\s*\(/,
  /\bexecuteSqlQuery\s*\(/,
  /\bverifyReferenceSolution\s*\(/,
  /\bacquireRunnerSlot\s*\(/,
  /\bexecuteCode\s*\(/,
];

/**
 * The per-user limiters in lib/recoveryRateLimit.ts. `authoring` is its own
 * budget so a mentor verifying a reference solution never spends what students
 * need for Run during a test.
 */
const LIMITERS = [/\ballowRunAttempt\s*\(/, /\ballowSubmissionAttempt\s*\(/, /\ballowAuthoringAttempt\s*\(/];

function routeFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...routeFiles(full));
    else if (entry === 'route.ts' || entry === 'route.tsx') found.push(full);
  }
  return found;
}

test('every route that executes code or a query takes a per-user rate limit', () => {
  const executing = [];
  const unlimited = [];

  for (const file of routeFiles(API_ROOT)) {
    const source = readFileSync(file, 'utf8');
    if (!EXECUTES.some((pattern) => pattern.test(source))) continue;

    const key = relative(API_ROOT, file).split(sep).join('/');
    executing.push(key);
    if (!LIMITERS.some((pattern) => pattern.test(source))) unlimited.push(key);
  }

  // A sanity check on the patterns themselves: if a rename made EXECUTES match
  // nothing, the test above would pass while checking nothing at all.
  if (executing.length === 0) {
    throw new Error('No executing routes found — the EXECUTES patterns are stale, not the routes clean.');
  }

  if (unlimited.length > 0) {
    throw new Error(
      `These routes run code or a query with no per-user rate limit:\n  ${unlimited.join('\n  ')}\n` +
        'Call allowRunAttempt (a Run or a preview), allowSubmissionAttempt (a Submit) or allowAuthoringAttempt (verifying a reference while authoring), and return 429 when it refuses.',
    );
  }
});
