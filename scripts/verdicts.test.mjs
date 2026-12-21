import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as judgeVerdict from '../lib/judgeVerdict.ts';
import { VERDICT_LABELS, verdictLabel } from '../lib/judgeVerdict.ts';
import { CHALLENGE_UNAVAILABLE_MESSAGE, isShareCodeFormat } from '../lib/challengeCopy.ts';
import { studentSafeTestResults } from '../lib/submissionAttempts.ts';

test('every runner verdict has a label, including the output limit', () => {
  assert.equal(VERDICT_LABELS.time_limit_exceeded, 'Time limit exceeded');
  assert.equal(VERDICT_LABELS.output_limit_exceeded, 'Output limit exceeded');
  assert.equal(verdictLabel('output_limit_exceeded', false), 'Output limit exceeded');
  // Verdicts come from the runner's result (lib/runner/policy.ts runVerdict), not from Judge0 status ids.
  assert.equal('verdictFor' in judgeVerdict, false);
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
