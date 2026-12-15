import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStageAttempt, stageExplainReady } from '../lib/stageGrading.ts';
import { finalRankingOrder } from '../lib/correctnessTier.ts';
import { studentSafeSubmission, assignRanks } from '../lib/submissionAttempts.ts';
const problem = { stages: [{ unlockThreshold: 1 }, { unlockThreshold: 1 }, { unlockThreshold: 1 }], testsVersion: 0 };
const attempt = (passed, hiddenPassed = passed, code = '# answer') => ({ code, language: 'python', passRate: (Number(passed) + Number(hiddenPassed)) / 2,
  testResults: [{ passed, hidden: false }, { passed: hiddenPassed, hidden: true }], createdAt: new Date('2026-12-11') });
test('locked direct grading refuses, including gaps in stored progress', () => {
  assert.throws(() => applyStageAttempt(problem, [], 1, attempt(true), 3), /Problem not found/);
});
test('stage attempts are separate; failed deeper work keeps completed stages', () => {
  const first = applyStageAttempt(problem, [], 0, attempt(true), 1);
  const next = applyStageAttempt(problem, first.stageProgress, 1, attempt(false), 1);
  assert.equal(next.stagesCompleted, 1);
  assert.equal(next.deepestStageIndex, 1);
  assert.equal(next.correctnessScore, 0);
  assert.deepEqual(next.stageTiers, [4, 0]);
  assert.throws(() => applyStageAttempt(problem, next.stageProgress, 1, attempt(true), 1), /attempts/);
});
test('later failure does not remove a pass or accepted code', () => {
  const first = applyStageAttempt(problem, [], 0, attempt(true), 3);
  const worse = applyStageAttempt(problem, first.stageProgress, 0, attempt(false, false, '# worse'), 3);
  assert.equal(worse.stagesCompleted, 1);
  assert.equal(worse.stageProgress[0].acceptedCode, '# answer');
  assert.equal(worse.stageProgress[0].attempts.length, 2);
});
test('a hidden pass can unlock at a threshold even when visible results differ', () => {
  const first = applyStageAttempt(problem, [], 0, attempt(true, false), 3);
  const next = applyStageAttempt(problem, first.stageProgress, 0, attempt(false, true, '# accepted'), 3);
  assert.equal(next.stagesCompleted, 1);
  assert.equal(next.stageProgress[0].acceptedCode, '# accepted');
});
test('ranking prioritizes completed stages and deepest tier; AI cannot compare different stages', () => {
  const rows = [
    { id: 'beginner', stagesCompleted: 0, deepestStageIndex: 0, correctnessTier: 4, aiScore: 100 },
    { id: 'advanced', stagesCompleted: 1, deepestStageIndex: 1, correctnessTier: 0, aiScore: 1 },
    { id: 'tier', stagesCompleted: 1, deepestStageIndex: 1, correctnessTier: 3, aiScore: 2 },
    { id: 'tie', stagesCompleted: 1, deepestStageIndex: 1, correctnessTier: 3, aiScore: 80 },
  ];
  assert.deepEqual(finalRankingOrder(rows).map(x => x.id), ['tie', 'tier', 'advanced', 'beginner']);
  assert.equal(assignRanks([{ stagesCompleted: 1, correctnessScore: 0 }], true)[0].rank, 1);
});
test('private stage attempts and raw AI scores never leave the student serializer', () => {
  const safe = studentSafeSubmission({ stageProgress: [{ acceptedCode: 'private', testResults: [{ expectedOutput: 'key' }] }], stageRevision: 9, aiScore: 97, stageTiers: [4, 2] });
  assert.equal(safe.stageProgress, undefined);
  assert.equal(safe.stageRevision, undefined);
  assert.equal(safe.aiScore, undefined);
  assert.deepEqual(safe.stageTiers, [4, 2]);
});
test('explain waits until the deepest stage is terminal', () => {
  const first = applyStageAttempt(problem, [], 0, attempt(true), 1);
  assert.equal(stageExplainReady(problem, first.stageProgress, 1), false);
  const failed = applyStageAttempt(problem, first.stageProgress, 1, attempt(false), 1);
  assert.equal(stageExplainReady(problem, failed.stageProgress, 1), true);
  assert.equal(stageExplainReady(problem, failed.stageProgress, 3), false);
});
