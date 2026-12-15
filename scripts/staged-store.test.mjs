import test from 'node:test';
import assert from 'node:assert/strict';
import Problem from '../models/problem.ts';
import Submission from '../models/submission.ts';
import { loadStudentStageProblem } from '../lib/stageStore.ts';

test('a stage without hints does not inherit the parent problem hints', async context => {
  const parent = {
    _id: '507f1f77bcf86cd799439011', visibility: 'open', problemFormat: 'coding',
    hints: { enabled: true, tiers: [{ tier: 1, text: 'Parent hint.' }] },
    stages: [{ title: 'Stage one', description: 'Solve this stage.', starterCode: { python: '# start' } }],
  };
  context.mock.method(Problem, 'findById', () => ({ select: () => ({ lean: async () => parent }) }));
  context.mock.method(Submission, 'findOne', () => ({ select: () => ({ lean: async () => null }) }));
  const selected = await loadStudentStageProblem(parent, { userId: '507f1f77bcf86cd799439022', emailVerified: true });
  assert.equal(selected.hints, undefined);
});
