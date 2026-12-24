import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBudget, createResultFile, differingCases, gradableJobs, gradeAll, roleOk, summarise } from './problem-sweep.mjs';

const graded = (...verdicts) => verdicts.map((verdict, i) => ({ verdict, passed: verdict === 'passed', hidden: i > 0 }));

test('summarise names the first failing case without its input or expected output', () => {
  assert.deepEqual(summarise(graded('passed', 'wrong_answer', 'runtime_error')), {
    passed: 1, total: 3, allPassed: false, firstFail: { index: 1, hidden: true, verdict: 'wrong_answer' },
  });
});

test('no cases is never a pass', () => {
  assert.equal(summarise([]).allPassed, false);
});

test('a reference must pass everything; a starter and a lazy solution must not', () => {
  const all = summarise(graded('passed', 'passed'));
  const some = summarise(graded('passed', 'wrong_answer'));
  assert.equal(roleOk('reference', all), true);
  assert.equal(roleOk('reference', some), false);
  assert.equal(roleOk('starter', all), false);
  assert.equal(roleOk('starter', some), true);
  assert.equal(roleOk('lazy', all), false);
});

test('differingCases lists the cases where sandbox and local disagree on pass or fail', () => {
  assert.deepEqual(differingCases(graded('passed', 'wrong_answer', 'passed'), [true, true, true]), [1]);
});

test('the budget refuses a new sandbox once estimated spend could pass the cap', () => {
  const budget = createBudget({ capUsd: 0.01, usdPerSecond: 0.001, reserveSeconds: 4 });
  const first = budget.start();
  const second = budget.start();
  assert.throws(() => budget.start(), /cost cap/);
  first(1);
  second(1);
  assert.equal(budget.spentUsd(), 0.002);
});

test('a staged problem gives one unit per stage, and a missing lazy solution stays null', () => {
  const stage = { testCases: [{ input: '', expectedOutput: '' }], starterCode: { python: 's' }, referenceSolution: 'r', referenceLanguage: 'python' };
  const jobs = gradableJobs('x', { problemFormat: 'coding', stages: [stage, stage], library: { stages: [{ lazySolution: 'l' }, {}] } });
  assert.deepEqual(jobs.map((job) => [job.stage, job.sources.lazy]), [[1, 'l'], [2, null]]);
});

const scratch = () => join(mkdtempSync(join(tmpdir(), 'tacet-sweep-')), 'out.json');
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

test('each row is on disk as soon as it is graded, and finish marks the file complete', () => {
  const path = scratch();
  let spent = 0;
  const file = createResultFile(path, () => ({ estimatedUsd: spent }));
  assert.equal(read(path).complete, false);
  spent = 0.01;
  file.unit({ slug: 'a' });
  assert.deepEqual(read(path), { complete: false, estimatedUsd: 0.01, units: [{ slug: 'a' }], database: [] });
  file.database({ slug: 'db' });
  file.finish();
  assert.equal(read(path).complete, true);
  assert.deepEqual(read(path).database, [{ slug: 'db' }]);
});

test('a tripped cost cap or a crash keeps the rows graded before it', async () => {
  const path = scratch();
  const file = createResultFile(path, () => ({}));
  const gradeOne = async (job) => {
    if (job === 3) throw new Error('cost cap: stop');
    return { job };
  };
  await assert.rejects(gradeAll([1, 2, 3, 4], gradeOne, file, 1), /cost cap/);
  assert.deepEqual(read(path).units, [{ job: 1 }, { job: 2 }]);
  assert.equal(read(path).complete, false);
});
