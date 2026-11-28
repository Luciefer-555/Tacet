import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verdictFor, VERDICT_LABELS } from '../lib/judgeVerdict.ts';
import { CHALLENGE_UNAVAILABLE_MESSAGE, isShareCodeFormat } from '../lib/challengeCopy.ts';
import { studentSafeTestResults } from '../lib/submissionAttempts.ts';

test('Judge0 status ids map to verdicts; only Accepted with matching output passes', () => {
  assert.equal(verdictFor(3, true), 'passed');
  assert.equal(verdictFor(3, false), 'wrong_answer');
  assert.equal(verdictFor(5, true), 'time_limit_exceeded', 'a time-out never passes, even with matching output');
  assert.equal(verdictFor(6, false), 'compilation_error');
  for (const id of [7, 8, 9, 10, 11, 12]) assert.equal(verdictFor(id, false), 'runtime_error');
  assert.equal(verdictFor(13, false), 'execution_error');
  assert.equal(verdictFor(14, false), 'execution_error');
  assert.equal(verdictFor(1, true), 'execution_error', 'queued/processing is not a result');
  assert.equal(verdictFor(null, true), 'passed', 'responses without a status fall back to output comparison');
  assert.equal(VERDICT_LABELS.time_limit_exceeded, 'Time limit exceeded');
});

test('hidden cases show students the verdict but never input or output', () => {
  const [hidden] = studentSafeTestResults([{ input: 'secret', expectedOutput: 'secret', actualOutput: 'x', passed: false, hidden: true, verdict: 'time_limit_exceeded' }]);
  assert.deepEqual(hidden, { passed: false, hidden: true, verdict: 'time_limit_exceeded' });
});

test('denied challenge copy and share-code format check', () => {
  assert.equal(CHALLENGE_UNAVAILABLE_MESSAGE, 'This code is invalid, expired, or not available to you. Ask your mentor for a new link.');
  assert.equal(isShareCodeFormat('ABCDEFGH'), true);
  assert.equal(isShareCodeFormat('abcdefgh'), true);
  assert.equal(isShareCodeFormat('ABCDEFG0'), false, '0 is not in the share-code alphabet');
  assert.equal(isShareCodeFormat('ABC'), false);
});
