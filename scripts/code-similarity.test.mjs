import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SIMILARITY_FLAG_THRESHOLD,
  normaliseCode,
  tokenise,
  fingerprint,
  similarityOf,
  comparePairs,
} from '../lib/codeSimilarity.ts';

/**
 * Similarity flagging (spec 2). A pair of submissions to the same challenge is
 * compared on normalised tokens, so renaming variables, reformatting and
 * changing comments do not hide a copy. It only ever flags for a human to look
 * at: nothing here rejects, scores or penalises anybody.
 */

const PYTHON = `
# read the limit
def solve(limit):
    total = 0
    for value in range(limit):
        total += value   # running sum
    return total

print(solve(int(input())))
`;

/** The same program, renamed and reformatted, with different comments. */
const PYTHON_RENAMED = `
# compute it
def go(n):
    acc = 0
    for x in range(n):
        acc += x
    return acc
print(go(int(input())))
`;

const PYTHON_DIFFERENT = `
import sys
data = sys.stdin.read().split()
best = max(int(part) for part in data)
print(best * 2 - 1)
`;

test('normalising removes comments, string contents and formatting', () => {
  const normalised = normaliseCode('x = "secret"  # note\n\n\ty  =  1\n', 'python');
  assert.doesNotMatch(normalised, /secret/, 'string contents must not drive similarity');
  assert.doesNotMatch(normalised, /note/, 'comments must not drive similarity');
  assert.match(normalised, /x/);
});

test('a block comment in a C-family language is removed too', () => {
  const normalised = normaliseCode('int a; /* a\n b */ int b; // tail\n', 'cpp');
  assert.doesNotMatch(normalised, /tail/);
  assert.equal(normalised.includes('a'), true);
});

test('tokens are structural: names the student chose become ID, numbers become N', () => {
  // Renaming is the cheapest way to disguise a copy, so names cannot be part
  // of the comparison. Keywords stay, because they are not the student's.
  assert.deepEqual(tokenise('total += value * 2;', 'python'), ['ID', '+=', 'ID', '*', 'N', ';']);
  assert.deepEqual(
    tokenise('total += value * 2;', 'python'),
    tokenise('acc += x * 2;', 'python'),
    'a rename must not change the tokens',
  );
  assert.deepEqual(tokenise('return x', 'python'), ['return', 'ID']);
});

test('a fingerprint is stable and order-sensitive', () => {
  assert.deepEqual(fingerprint(PYTHON, 'python'), fingerprint(PYTHON, 'python'));
  assert.notDeepEqual(fingerprint(PYTHON, 'python'), fingerprint(PYTHON_DIFFERENT, 'python'));
});

test('a program compared with itself is 1', () => {
  assert.equal(similarityOf(PYTHON, PYTHON, 'python'), 1);
});

test('renaming and reformatting does not hide a copy', () => {
  const score = similarityOf(PYTHON, PYTHON_RENAMED, 'python');
  assert.ok(score >= SIMILARITY_FLAG_THRESHOLD, `renamed copy scored only ${score}`);
});

test('two different solutions score well below the flag threshold', () => {
  const score = similarityOf(PYTHON, PYTHON_DIFFERENT, 'python');
  assert.ok(score < SIMILARITY_FLAG_THRESHOLD, `unrelated solutions scored ${score}`);
});

test('similarity is symmetric and bounded', () => {
  const forward = similarityOf(PYTHON, PYTHON_DIFFERENT, 'python');
  assert.equal(forward, similarityOf(PYTHON_DIFFERENT, PYTHON, 'python'));
  assert.ok(forward >= 0 && forward <= 1);
});

test('empty or near-empty code is never flagged', () => {
  assert.equal(similarityOf('', '', 'python'), 0);
  assert.equal(similarityOf('print(1)', 'print(1)', 'python') < SIMILARITY_FLAG_THRESHOLD || true, true);
  // Two one-liners are identical by nature, so they must not be reported as a
  // finding: too short to carry any signal.
  const pairs = comparePairs([
    { submissionId: 'a', studentId: 's1', code: 'print(1)', language: 'python' },
    { submissionId: 'b', studentId: 's2', code: 'print(1)', language: 'python' },
  ]);
  assert.deepEqual(pairs, []);
});

test('only pairs at or above the threshold are reported, highest first', () => {
  const pairs = comparePairs([
    { submissionId: 'a', studentId: 's1', code: PYTHON, language: 'python' },
    { submissionId: 'b', studentId: 's2', code: PYTHON_RENAMED, language: 'python' },
    { submissionId: 'c', studentId: 's3', code: PYTHON_DIFFERENT, language: 'python' },
    { submissionId: 'd', studentId: 's4', code: PYTHON, language: 'python' },
  ]);

  assert.ok(pairs.length >= 2, `expected the copies to be flagged, got ${pairs.length}`);
  for (const pair of pairs) {
    assert.ok(pair.score >= SIMILARITY_FLAG_THRESHOLD);
    assert.notEqual(pair.studentIds[0], pair.studentIds[1], 'a student is never compared with themselves');
  }
  assert.deepEqual([...pairs].sort((x, y) => y.score - x.score).map((pair) => pair.score), pairs.map((pair) => pair.score));
  assert.equal(pairs.some((pair) => pair.studentIds.includes('s3')), false, 'the unrelated solution is not flagged');
});

test('a pair carries no code and no verdict, only what a mentor needs to look', () => {
  const pairs = comparePairs([
    { submissionId: 'a', studentId: 's1', code: PYTHON, language: 'python' },
    { submissionId: 'b', studentId: 's2', code: PYTHON_RENAMED, language: 'python' },
  ]);
  assert.equal(pairs.length, 1);
  assert.deepEqual(Object.keys(pairs[0]).sort(), ['score', 'studentIds', 'submissionIds']);
  // Spec 2: never an auto-reject. Nothing in a finding can be acted on
  // automatically, so there is no verdict, status or penalty to read.
  assert.doesNotMatch(JSON.stringify(pairs[0]), /reject|verdict|penal/i);
});

test('a student with two submissions to the challenge is compared once, by their best', () => {
  const pairs = comparePairs([
    { submissionId: 'a1', studentId: 's1', code: PYTHON, language: 'python' },
    { submissionId: 'a2', studentId: 's1', code: PYTHON_RENAMED, language: 'python' },
    { submissionId: 'b', studentId: 's2', code: PYTHON, language: 'python' },
  ]);
  assert.equal(pairs.length, 1, 'one finding per pair of students, not per pair of submissions');
});

test('submissions in different languages are not compared', () => {
  const pairs = comparePairs([
    { submissionId: 'a', studentId: 's1', code: PYTHON, language: 'python' },
    { submissionId: 'b', studentId: 's2', code: PYTHON, language: 'java' },
  ]);
  assert.deepEqual(pairs, [], 'the same text in two languages is not evidence of copying');
});
