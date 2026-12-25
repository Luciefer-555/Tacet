import test from 'node:test';
import assert from 'node:assert/strict';

import { namedFindings, MAX_COMPARED_SUBMISSIONS } from '../lib/similarityFindings.ts';

/**
 * What a mentor is shown for spec 2. A finding names two students and how
 * similar their work is, and nothing else: no verdict, no penalty, no code.
 * The code itself is a second, deliberate request.
 */

const pairs = [
  { score: 0.91, studentIds: ['s1', 's2'], submissionIds: ['a', 'b'] },
  { score: 0.72, studentIds: ['s2', 's3'], submissionIds: ['b', 'c'] },
];

const students = new Map([
  ['s1', { name: 'Asha', college: 'SVCE' }],
  ['s2', { name: 'Ben', college: 'SVCE' }],
]);

test('a finding carries each student name and a whole-number percentage', () => {
  const findings = namedFindings(pairs, students);
  assert.equal(findings[0].similarityPercent, 91);
  assert.deepEqual(findings[0].students.map((student) => student.name), ['Asha', 'Ben']);
  assert.deepEqual(findings[0].submissionIds, ['a', 'b']);
});

test('a student the lookup did not return is still named, never dropped', () => {
  const findings = namedFindings(pairs, students);
  assert.equal(findings.length, 2, 'a missing name must not remove a finding');
  assert.equal(findings[1].students[1].name, 'Unknown student');
  assert.equal(JSON.stringify(findings).includes('s3'), false, 'no student id is passed on');
});

test('a finding holds no code and no verdict', () => {
  const finding = namedFindings(pairs, students)[0];
  assert.deepEqual(Object.keys(finding).sort(), ['similarityPercent', 'students', 'submissionIds']);
  assert.doesNotMatch(JSON.stringify(finding), /code|reject|verdict|penal|cheat/i);
});

test('the comparison is capped, because it is quadratic', () => {
  assert.ok(MAX_COMPARED_SUBMISSIONS >= 100, 'a pilot cohort must fit');
  assert.ok(MAX_COMPARED_SUBMISSIONS <= 500, 'an uncapped n-squared comparison is a denial of service');
});

test('no submissions means no findings, not an error', () => {
  assert.deepEqual(namedFindings([], new Map()), []);
});

test('flag counts say how many pairs a submission is in, and nothing more', async () => {
  const { flagCountsBySubmission } = await import('../lib/similarityFindings.ts');
  const findings = [
    { similarityPercent: 97, students: [], submissionIds: ['a', 'b'] },
    { similarityPercent: 91, students: [], submissionIds: ['a', 'c'] },
  ];
  const counts = flagCountsBySubmission(findings);
  assert.deepEqual(counts, { a: 2, b: 1, c: 1 });
  // A submission in no pair is absent rather than zero, so the UI shows no
  // indicator at all instead of "0 similar".
  assert.equal('d' in counts, false);
  assert.deepEqual(flagCountsBySubmission([]), {});
  assert.deepEqual(flagCountsBySubmission(undefined), {});
});

test('flag counts carry no score, verdict or ordering', async () => {
  const { flagCountsBySubmission } = await import('../lib/similarityFindings.ts');
  const counts = flagCountsBySubmission([
    { similarityPercent: 99, students: [{ name: 'A', college: null }], submissionIds: ['a', 'b'] },
  ]);
  // Only counts come out: no percentages, names or judgements to act on.
  assert.deepEqual(Object.values(counts), [1, 1]);
  assert.ok(Object.values(counts).every((value) => typeof value === 'number'));

  // And the ranked order is computed from the tier and the panel alone, so a
  // flagged submission cannot be pushed down by being flagged.
  const { finalRankingOrder } = await import('../lib/correctnessTier.ts');
  const rows = [
    { _id: 'a', correctnessScore: 1, aiScore: 90 },
    { _id: 'b', correctnessScore: 1, aiScore: 80 },
  ];
  assert.deepEqual(finalRankingOrder(rows).map((row) => row._id), ['a', 'b']);
  assert.deepEqual(
    finalRankingOrder(rows.map((row) => ({ ...row, similarityFlags: counts[row._id] }))).map((row) => row._id),
    ['a', 'b'],
    'the same order with flags attached',
  );
});
