import assert from 'node:assert/strict';
import { test } from 'node:test';

import Problem from '../models/problem.ts';
import Submission from '../models/submission.ts';

// Imported modules read these at load time; nothing connects. Placeholders only.
for (const name of ['MONGODB_URI', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD', 'RANKING_SERVICE_SECRET']) {
  process.env[name] ??= name === 'MONGODB_URI' ? 'mongodb://127.0.0.1:1/test' : name === 'NEO4J_URI' ? 'bolt://127.0.0.1:1' : 'test-only';
}
const { applyChallengeEdit } = await import('../lib/challengeEditing.ts');

const PROBLEM_ID = '507f1f77bcf86cd799439011';

/** A mongoose query that resolves to `value`, whatever is chained on it. */
function query(value) {
  const chain = { select: () => chain, lean: async () => value };
  return chain;
}

for (const challenge of [{ problemFormat: 'coding' }, { problemFormat: 'coding', templateKind: 'algorithm' }]) test(`the AI-assisted round cannot be turned on for ${JSON.stringify(challenge)}`, async (context) => {
  let writes = 0;
  context.mock.method(Problem, 'findOneAndUpdate', () => { writes += 1; return query({ _id: PROBLEM_ID }); });
  context.mock.method(Submission, 'countDocuments', async () => 0);

  const result = await applyChallengeEdit({ _id: PROBLEM_ID, ...challenge }, { aiRound: { enabled: true } });
  assert.equal(result.refused, true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'AI_ROUND_NOT_ALLOWED');
  assert.equal(writes, 0);
});

for (const templateKind of ['debugging', 'code_review']) test(`a ${templateKind} challenge may turn the AI-assisted round on`, async (context) => {
  let written;
  context.mock.method(Problem, 'findOneAndUpdate', (_filter, change) => { written = change.$set; return query({ _id: PROBLEM_ID }); });
  context.mock.method(Submission, 'countDocuments', async () => 0);

  const result = await applyChallengeEdit({ _id: PROBLEM_ID, problemFormat: 'coding', templateKind }, { aiRound: { enabled: true } });
  assert.equal(result.refused, false);
  assert.deepEqual(written.aiRound, { enabled: true });
});

test('seeded variants are refused on a template that has none', async () => {
  const result = await applyChallengeEdit(
    { _id: PROBLEM_ID, problemFormat: 'coding', templateKind: 'debugging' },
    { seededVariants: { enabled: true, slots: [{ name: 'n', type: 'int', min: 1, max: 9 }] } },
  );
  assert.equal(result.refused, true);
  assert.equal(result.status, 400);
});

test('the AI-assisted round can still be turned off', async (context) => {
  let written;
  context.mock.method(Problem, 'findOneAndUpdate', (_filter, change) => { written = change.$set; return query({ _id: PROBLEM_ID }); });
  context.mock.method(Submission, 'countDocuments', async () => 0);

  const result = await applyChallengeEdit({ _id: PROBLEM_ID, problemFormat: 'coding', aiRound: { enabled: true } }, { aiRound: { enabled: false } });
  assert.equal(result.refused, false);
  assert.deepEqual(written.aiRound, { enabled: false });
});
