import test from 'node:test';
import assert from 'node:assert/strict';
import { stageList, stageSummary, stageStarter, stagesSchema } from '../lib/problemStages.ts';
import { canAccessProblemStage } from '../lib/access.ts';
import Problem from '../models/problem.ts';
import Submission from '../models/submission.ts';

const stage = (extra = {}) => ({ title: 'Tokenize', description: 'Split words.', starterCode: { python: '# start' },
  testCases: [{ input: 'a', expectedOutput: 'a', hidden: false }, { input: 'b', expectedOutput: 'b', hidden: true }], ...extra });
const problem = { stages: [stage(), stage(), stage()], testsVersion: 2 };
const progress = (extra = {}) => [{ stageIndex: 0, testsVersion: 2, hiddenPassRate: 1, correctnessScore: 1,
  acceptedCode: 'print("accepted")', acceptedLanguage: 'python', ...extra }];

test('legacy problems are a single stage without changing their content', () => {
  const legacy = { title: 'Old', description: 'Old statement', testCases: [] };
  assert.deepEqual(stageList(legacy), [legacy]);
  assert.equal(canAccessProblemStage(true, legacy, [], 0).allowed, true);
  assert.equal(canAccessProblemStage(true, legacy, [], 1).allowed, false);
});
test('only contiguous passes unlock later stages; hidden correctness decides', () => {
  assert.equal(canAccessProblemStage(true, problem, [], 1).allowed, false);
  assert.equal(canAccessProblemStage(true, problem, progress(), 1).allowed, true);
  assert.equal(canAccessProblemStage(true, problem, progress({ hiddenPassRate: 0.5, correctnessScore: 0.9 }), 1).allowed, false);
  assert.equal(canAccessProblemStage(true, problem, [...progress(), { stageIndex: 2, testsVersion: 2, hiddenPassRate: 1 }], 2).allowed, false);
});
test('thresholds, stale tests, invalid indices and parent access fail closed', () => {
  const threshold = { ...problem, stages: [stage({ unlockThreshold: 0.5 }), stage()] };
  assert.equal(canAccessProblemStage(true, threshold, progress({ hiddenPassRate: 0.5 }), 1).allowed, true);
  assert.equal(canAccessProblemStage(true, problem, progress({ testsVersion: 1 }), 1).allowed, false);
  for (const index of [-1, 0.5, NaN, 4]) assert.equal(canAccessProblemStage(true, problem, progress(), index).allowed, false);
  assert.deepEqual(canAccessProblemStage(false, problem, progress(), 0), canAccessProblemStage(true, problem, [], 1));
});
test('starter carries accepted code only in its language; independent stages opt out', () => {
  assert.deepEqual(stageStarter(problem, progress(), 1), { python: 'print("accepted")' });
  assert.deepEqual(stageStarter({ ...problem, stages: [stage(), stage({ independent: true })] }, progress(), 1), { python: '# start' });
  assert.deepEqual(stageStarter(problem, progress({ hiddenPassRate: 0 }), 1), { python: '# start' });
});
test('safe stepper has no statements, answers, code or hints', () => {
  const result = stageSummary(problem, progress(), 1);
  assert.deepEqual(result.map(s => s.state), ['passed', 'current', 'locked']);
  assert.deepEqual(Object.keys(result[0]).sort(), ['index', 'state', 'tier', 'title']);
});
test('stage authoring requires visible and hidden cases and bounded thresholds', () => {
  assert.equal(stagesSchema.safeParse([stage()]).success, true);
  for (const stages of [[], [stage({ unlockThreshold: 0 })], [stage({ unlockThreshold: 1.1 })],
    [stage({ testCases: [{ input: '', expectedOutput: '', hidden: false }] })]]) {
    assert.equal(stagesSchema.safeParse(stages).success, false);
  }
});
test('stage definitions and progress are private by default in Mongo projections', () => {
  assert.equal(Problem.schema.path('stages').options.select, false);
  assert.equal(Submission.schema.path('stageProgress').options.select, false);
});
