import test from 'node:test';
import assert from 'node:assert/strict';

import {
  spearman,
  systemOrderIds,
  humanAgreement,
  blindReviewSheet,
} from '../lib/humanValidation.ts';

// Six submissions whose system order is known from the sort keys alone:
// tier first, then AI score, then the earliest submission.
const ROWS = [
  { _id: 'b', correctnessTier: 4, aiScore: 70, submittedAt: '2026-12-01T10:00:00Z', code: 'print(2)', language: 'python' },
  { _id: 'a', correctnessTier: 4, aiScore: 90, submittedAt: '2026-12-01T11:00:00Z', code: 'print(1)', language: 'python' },
  { _id: 'd', correctnessTier: 2, aiScore: 95, submittedAt: '2026-12-01T12:00:00Z', code: 'print(4)', language: 'python' },
  { _id: 'c', correctnessTier: 3, aiScore: 10, submittedAt: '2026-12-01T13:00:00Z', code: 'print(3)', language: 'python' },
  { _id: 'f', correctnessTier: 0, aiScore: null, submittedAt: '2026-12-01T14:00:00Z', code: '', language: 'python' },
  { _id: 'e', correctnessTier: 1, aiScore: 50, submittedAt: '2026-12-01T15:00:00Z', code: 'print(5)', language: 'python' },
];

const SYSTEM = ['a', 'b', 'c', 'd', 'e', 'f'];

test('the system order is the ranked-list order, not the order rows arrived in', () => {
  assert.deepEqual(systemOrderIds(ROWS), SYSTEM);
});

test('Spearman is 1 for the same order and -1 for the reverse', () => {
  assert.equal(spearman([1, 2, 3, 4], [1, 2, 3, 4]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
});

test('Spearman averages tied ranks rather than breaking the tie arbitrarily', () => {
  assert.ok(Math.abs(spearman([1, 2, 3, 4], [1, 2, 2, 4]) - 0.9486832) < 1e-6);
});

test('a series with no variation correlates with nothing, and says 0 rather than NaN', () => {
  assert.equal(spearman([1, 2, 3], [7, 7, 7]), 0);
  assert.ok(!Number.isNaN(spearman([1, 2, 3], [7, 7, 7])));
});

test('Spearman refuses series it cannot correlate instead of returning a number', () => {
  assert.throws(() => spearman([1, 2, 3], [1, 2]), /same length/);
  assert.throws(() => spearman([1], [1]), /at least two/);
});

test('a reviewer who agrees with the system scores 1', () => {
  const agreement = humanAgreement(SYSTEM, ROWS);
  assert.equal(agreement.submissions, 6);
  assert.equal(agreement.spearman, 1);
  assert.equal(agreement.invertedPairs, 0);
  assert.equal(agreement.sameTopChoice, true);
});

test('a reviewer who reverses the system scores -1', () => {
  const agreement = humanAgreement([...SYSTEM].reverse(), ROWS);
  assert.equal(agreement.spearman, -1);
  // Every one of the 15 pairs is the wrong way round.
  assert.equal(agreement.invertedPairs, 15);
  assert.equal(agreement.sameTopChoice, false);
});

test('one swapped pair is reported as one inverted pair, not as a failed validation', () => {
  const swapped = ['b', 'a', 'c', 'd', 'e', 'f'];
  const agreement = humanAgreement(swapped, ROWS);
  assert.equal(agreement.invertedPairs, 1);
  assert.ok(agreement.spearman > 0.9 && agreement.spearman < 1);
  assert.equal(agreement.sameTopChoice, false);
});

test('a human order that omits a submission is refused, not silently truncated', () => {
  assert.throws(() => humanAgreement(['a', 'b', 'c', 'd', 'e'], ROWS), /missing/i);
});

test('a human order with an id that is not in the set is refused', () => {
  assert.throws(() => humanAgreement(['a', 'b', 'c', 'd', 'e', 'z'], ROWS), /unknown/i);
});

test('a human order that names the same submission twice is refused', () => {
  assert.throws(() => humanAgreement(['a', 'a', 'b', 'c', 'd', 'e'], ROWS), /twice|duplicate/i);
});

test('fewer than two submissions cannot be validated, and says so', () => {
  assert.throws(() => humanAgreement(['a'], [ROWS[1]]), /at least two/);
});

test('the review sheet carries the work and no identity', () => {
  const sheet = blindReviewSheet(ROWS);

  assert.equal(sheet.submissions.length, 6);
  // The reviewer's blank to fill in, in the order they are asked to rank.
  assert.deepEqual(sheet.humanOrder, []);

  const serialized = JSON.stringify(sheet);
  for (const field of ['aiScore', 'aiRationale', 'correctnessTier', 'studentId', 'email', 'username']) {
    assert.ok(!serialized.includes(field), `the sheet exposes ${field}, which would anchor the reviewer`);
  }

  // The code is what they are ranking, so it has to be there.
  assert.ok(serialized.includes('print(1)'));
  for (const entry of sheet.submissions) {
    assert.match(entry.label, /^[A-Z]{1,2}$/, 'submissions are labelled, not named');
    assert.equal(typeof entry.id, 'string');
  }
  // The labels are shuffled against the system order, so a reviewer working
  // down the sheet is not being handed the system's answer.
  assert.notDeepEqual(sheet.submissions.map((entry) => entry.id), systemOrderIds(ROWS));
});

test('the sheet is deterministic for the same seed and different for another', () => {
  const first = blindReviewSheet(ROWS, { seed: 'pilot-1' });
  const again = blindReviewSheet(ROWS, { seed: 'pilot-1' });
  const other = blindReviewSheet(ROWS, { seed: 'pilot-2' });

  assert.deepEqual(first.submissions.map((entry) => entry.id), again.submissions.map((entry) => entry.id));
  assert.notDeepEqual(first.submissions.map((entry) => entry.id), other.submissions.map((entry) => entry.id));
});

test('a reviewer can answer in labels and still be scored', () => {
  const sheet = blindReviewSheet(ROWS, { seed: 'pilot-1' });
  const byLabel = Object.fromEntries(sheet.submissions.map((entry) => [entry.id, entry.label]));
  const perfectInLabels = SYSTEM.map((id) => byLabel[id]);

  const agreement = humanAgreement(perfectInLabels, ROWS, { labels: sheet.submissions });
  assert.equal(agreement.spearman, 1);
});
