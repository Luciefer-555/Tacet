import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { OpenProblemInputSchema } from './schema.mjs';
import { assertVerifiedBeforeApply, describeVerification } from './index.mjs';
import { localRunnerFor, outputMatches, verifySeedReference } from './verifyReference.mjs';

/** TACET's own authored set. problems/open/ holds fetched problems and is gitignored. */
const PILOT_DIR = resolve(process.cwd(), 'problems', 'pilot');

const codingBase = {
  title: 'Reverse a String',
  statement: 'Write a program that reverses a string read from stdin.',
  difficulty: 'Easy',
  problemFormat: 'coding',
  testCases: [
    { input: 'hello', expectedOutput: 'olleh', hidden: false },
    { input: 'world', expectedOutput: 'dlrow', hidden: true },
  ],
  starterCode: { python: 'import sys\n' },
  referenceSolution: 'import sys\nprint(sys.stdin.read().strip()[::-1])\n',
  referenceLanguage: 'python',
  sourceCompany: 'Acme Corp',
  sourceUrl: 'https://example.com/problems/reverse-string',
  sourceLicence: 'MIT',
  sourceFetchedAt: '2026-01-15T00:00:00Z',
};

test('a coding problem must carry a reference solution', () => {
  const missing = OpenProblemInputSchema.safeParse({ ...codingBase, referenceSolution: undefined });
  assert.equal(missing.success, false, 'a coding problem with no reference solution must be refused');
  assert.ok(
    missing.error.issues.some((issue) => issue.path.includes('referenceSolution')),
    'the error should name referenceSolution',
  );
});

test('the reference language must be one of the offered languages', () => {
  const mismatched = OpenProblemInputSchema.safeParse({ ...codingBase, referenceLanguage: 'java' });
  assert.equal(mismatched.success, false, 'a reference in a language the problem does not offer must be refused');
});

test('a coding problem must carry at least one hidden test case', () => {
  const allVisible = OpenProblemInputSchema.safeParse({
    ...codingBase,
    testCases: [{ input: 'hello', expectedOutput: 'olleh', hidden: false }],
  });
  assert.equal(allVisible.success, false, 'with every case visible the answer key is the problem statement');
});

test('an open-ended problem needs no reference solution', () => {
  const openEnded = OpenProblemInputSchema.safeParse({
    ...codingBase,
    problemFormat: 'open_ended',
    referenceSolution: undefined,
    referenceLanguage: undefined,
  });
  assert.equal(openEnded.success, true);
});

test('output comparison matches the grader: trailing whitespace only', () => {
  assert.equal(outputMatches('42\n', '42'), true);
  assert.equal(outputMatches('42', '42\n\n'), true);
  assert.equal(outputMatches(' 42', '42'), false, 'leading whitespace is significant');
  assert.equal(outputMatches('4\n2', '42'), false, 'an inner newline is significant');
});

test('a reference solution is run against every case, hidden ones included', async () => {
  const result = await verifySeedReference(codingBase, { env: {} });
  assert.equal(result.unverifiable, false);
  assert.equal(result.verified, true, 'the reference solution should pass its own tests');
  assert.equal(result.results.length, 2, 'both the visible and the hidden case must run');
});

test('a wrong expected output is reported, and a hidden case never leaks its content', async () => {
  const wrong = {
    ...codingBase,
    testCases: [
      { input: 'hello', expectedOutput: 'olleh', hidden: false },
      { input: 'world', expectedOutput: 'NOT-THE-ANSWER', hidden: true },
    ],
  };
  const result = await verifySeedReference(wrong, { env: {} });
  assert.equal(result.verified, false);
  const failed = result.results.filter((r) => !r.passed);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].hidden, true);
  const report = JSON.stringify(result);
  assert.ok(!report.includes('NOT-THE-ANSWER'), 'a hidden expected output must never appear in the report');
  assert.ok(!report.includes('dlrow'), 'a hidden case output must never appear in the report');
});

test('a language this machine cannot run is unverifiable, not quietly passed', async () => {
  assert.equal(localRunnerFor('rust'), null, 'if rustc gains a local runner, update this test');
  const rustProblem = {
    ...codingBase,
    starterCode: { rust: 'fn main() {}\n' },
    referenceSolution: 'fn main() {}\n',
    referenceLanguage: 'rust',
  };
  const result = await verifySeedReference(rustProblem, { env: {} });
  assert.equal(result.unverifiable, true, 'with no local runner and no E2B key the answer is "unknown", never "verified"');
  assert.equal(result.verified, false);
  assert.match(result.reason, /E2B_API_KEY/);
});

test('with E2B_API_KEY a compiled language runs every case in one sandbox and is checked like the grader', async () => {
  const rustProblem = {
    ...codingBase,
    starterCode: { rust: 'fn main() {}\n' },
    referenceSolution: 'fn main() {}\n',
    referenceLanguage: 'rust',
  };
  const requests = [];
  const run = async (request) => {
    requests.push(request);
    return request.programs.map((program, index) => ({
      // The second case prints a wrong answer; a crash would show as a failure too.
      stdout: index === 1 ? 'wrong\n' : `${codingBase.testCases[index].expectedOutput}\n`,
      stderr: '', exitCode: 0, runtimeMs: 5, timedOut: false, outputLimited: false, compileError: false,
    }));
  };
  const result = await verifySeedReference(rustProblem, { env: { E2B_API_KEY: 'test-only' }, run });
  assert.equal(requests.length, 1, 'one sandbox for the whole problem');
  assert.equal(requests[0].language, 'rust');
  assert.deepEqual(requests[0].programs.map((program) => program.stdin), codingBase.testCases.map((testCase) => testCase.input));
  assert.equal(result.unverifiable, false);
  assert.equal(result.verified, false);
  assert.deepEqual(result.results.map((entry) => entry.passed), codingBase.testCases.map((_, index) => index !== 1));

  const compileFailed = await verifySeedReference(rustProblem, {
    env: { E2B_API_KEY: 'test-only' },
    run: async (request) => request.programs.map(() => ({ stdout: '', stderr: 'error[E0425]', exitCode: null, runtimeMs: null, timedOut: false, outputLimited: false, compileError: true })),
  });
  assert.equal(compileFailed.verified, false);
  assert.match(compileFailed.results[0].failure, /compile/);

  const outage = await verifySeedReference(rustProblem, { env: { E2B_API_KEY: 'test-only' }, run: async () => { throw Object.assign(new Error('x'), { name: 'RunnerError', kind: 'unavailable' }); } });
  assert.equal(outage.verified, false, 'an outage never counts as verified');
});

/**
 * The pilot set itself. Every authored problem must parse, and every reference
 * solution written in a language this machine can run must pass its own tests.
 * This is what stops a problem reaching a student with an answer key that is
 * wrong — nobody would find out until a student lost marks for being right.
 */
test('every authored problem parses and its reference solution passes its own tests', async () => {
  const files = readdirSync(PILOT_DIR).filter((name) => name.endsWith('.json') && !name.startsWith('_'));
  assert.ok(files.length >= 8, `the pilot needs at least 8 authored problems, found ${files.length}`);

  const unverifiable = [];
  for (const name of files) {
    const parsed = OpenProblemInputSchema.safeParse(JSON.parse(readFileSync(join(PILOT_DIR, name), 'utf8')));
    assert.equal(parsed.success, true, `${name} does not match the seed schema: ${parsed.error?.message}`);
    if (parsed.data.problemFormat !== 'coding') continue;

    const result = await verifySeedReference(parsed.data, { env: {} });
    if (result.unverifiable) {
      unverifiable.push(`${name} (${parsed.data.referenceLanguage})`);
      continue;
    }
    assert.equal(result.verified, true, `${name}: the reference solution fails its own tests`);
  }

  // Rust needs E2B; the seeder refuses to apply what it could not verify, so
  // an unverifiable problem is recorded here rather than silently skipped.
  console.log(`unverifiable without E2B: ${unverifiable.length ? unverifiable.join(', ') : 'none'}`);
});

test('the seeder refuses to apply a problem it could not verify', () => {
  assert.throws(
    () => assertVerifiedBeforeApply('problems/open/x.json', { verified: false, unverifiable: true, reason: 'No local runner for rust; set E2B_API_KEY to verify it.', results: [] }),
    /Refusing to apply .*E2B_API_KEY/s,
  );
  assert.throws(
    () => assertVerifiedBeforeApply('problems/open/x.json', { verified: false, unverifiable: false, reason: null, results: [{ index: 0, hidden: false, passed: true }, { index: 1, hidden: true, passed: false }] }),
    /FAILS cases 1/,
  );
  assertVerifiedBeforeApply('problems/open/x.json', { verified: true, unverifiable: false, reason: null, results: [{ index: 0, hidden: false, passed: true }] });
});

test('the console verdict never carries a hidden case content', () => {
  const verdict = describeVerification({
    verified: false,
    unverifiable: false,
    reason: null,
    results: [{ index: 0, hidden: true, passed: false, failure: null }],
  });
  assert.match(verdict, /FAILS cases 0/);
});
