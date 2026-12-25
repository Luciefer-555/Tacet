import assert from 'node:assert/strict';
import { test } from 'node:test';

import ExplainSession from '../models/explainSession.ts';
import Problem from '../models/problem.ts';
import RankJob from '../models/rankJob.ts';
import Submission from '../models/submission.ts';

// Imported modules read these at load time; nothing connects. Placeholders only.
for (const name of ['MONGODB_URI', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD', 'RANKING_SERVICE_SECRET']) {
  process.env[name] ??= name === 'MONGODB_URI' ? 'mongodb://127.0.0.1:1/test' : name === 'NEO4J_URI' ? 'bolt://127.0.0.1:1' : 'test-only';
}
const { aiScoreBand, finalRankingOrder, publicScoreView } = await import('../lib/correctnessTier.ts');
const { startRankJob } = await import('../lib/rankingJobs.ts');
const { RANKED_EXPORT_HEADER, rankedListCsv } = await import('../lib/rankedExport.ts');
const { REVIEW_ROW_FIELDS } = await import('../lib/reviewPaging.ts');
const { SKILL_AXES, buildSkillProfile } = await import('../lib/skillProfile.ts');
const { buildAttemptPushUpdate } = await import('../lib/submissionAttempts.ts');

/**
 * The quiz is advice for the company and nothing else (D-67, D-69). Nothing it
 * holds reaches the ranking service or a sort, and no quiz number is shown.
 * Storage and the code hash are covered in quiz-store.test.mjs.
 */

const PROBLEM_ID = '507f1f77bcf86cd799439011';
const STUDENT_ID = '507f1f77bcf86cd799439022';

const OLD_CODE = 'def solve(nums):\n    total = 0\n    for n in nums:\n        total += n\n    return total\n';
const NEW_CODE = 'def solve(nums):\n    seen = {}\n    for n in sorted(nums):\n        seen[n] = 1\n    return len(seen)\n';

/** A mongoose query that resolves to `value`, whatever is chained on it. */
function query(value) {
  const chain = { select: () => chain, sort: () => chain, limit: () => chain, lean: async () => value };
  return chain;
}

// ---------------------------------------------------------------- 1. ranking

async function rankPayloadFor(context, explainScore) {
  for (const method of ['find', 'findOne', 'aggregate']) {
    context.mock.method(ExplainSession, method, () => { throw new Error('ranking must never read the quiz'); });
  }
  const row = {
    _id: { toString: () => '507f1f77bcf86cd799439033' },
    code: OLD_CODE,
    language: 'python',
    submittedAt: new Date('2026-12-01T00:00:00Z'),
    testResults: [{ passed: true, hidden: false }],
    ...(explainScore === undefined ? {} : { explainScore }),
  };
  let sent;
  context.mock.method(RankJob, 'findOne', () => query(null));
  context.mock.method(RankJob, 'create', async () => ({ toObject: () => ({ _id: 'job1' }) }));
  context.mock.method(RankJob, 'findOneAndUpdate', () => query({ _id: 'job1' }));
  context.mock.method(Problem, 'findById', () => query({ skillTags: [] }));
  context.mock.method(Submission, 'find', () => query([row]));
  context.mock.method(Submission, 'bulkWrite', async () => ({}));
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, json: async () => ({ jobId: 'service-job' }) };
  });
  await startRankJob({ _id: PROBLEM_ID, title: 'Sum', description: 'Add.', problemFormat: 'coding' }, STUDENT_ID);
  context.mock.restoreAll();
  return sent;
}

test('skipping, failing and acing the quiz give identical rank and band', async (context) => {
  const skipped = await rankPayloadFor(context, undefined);
  const failed = await rankPayloadFor(context, 0);
  const aced = await rankPayloadFor(context, 100);
  assert.ok(skipped.submissions.length === 1, 'the submission was sent for ranking');
  assert.deepEqual(failed, skipped, 'a failed quiz changes what the judge is sent');
  assert.deepEqual(aced, skipped, 'an aced quiz changes what the judge is sent');

  const rows = [
    { id: 'aced', correctnessScore: 1, aiScore: 72, explainScore: 100, submittedAt: '2026-12-03' },
    { id: 'failed', correctnessScore: 1, aiScore: 72, explainScore: 0, submittedAt: '2026-12-01' },
    { id: 'skipped', correctnessScore: 1, aiScore: 72, submittedAt: '2026-12-02' },
  ];
  assert.deepEqual(finalRankingOrder(rows).map((row) => row.id), ['failed', 'skipped', 'aced']);
  assert.deepEqual(rows.map((row) => aiScoreBand(row.aiScore)), ['70-79', '70-79', '70-79']);
});

// ------------------------------------------------------- 2. never a grade

test('the ranked export has no quiz score column or value', () => {
  assert.equal(RANKED_EXPORT_HEADER.includes('Explain score'), false);
  const csv = rankedListCsv([{ rank: 1, name: 'Asha', contact: 'a@b.edu', passPercent: 100, attemptsUsed: 1, aiScore: 81, explainScore: 67, flags: [], lastSubmittedAt: null }]);
  assert.equal(csv.includes('67'), false, csv);
});

test('the skill profile has no quiz axis', () => {
  assert.equal(SKILL_AXES.includes('explain'), false);
  const profile = buildSkillProfile({ solves: [{ problemId: 'p1', correctnessScore: 1, cohort: [1], explainScore: 90 }] });
  assert.equal(profile.axes.some((axis) => axis.label === 'Explaining code'), false);
});

test('no submission read or view hands out the quiz score', () => {
  assert.equal(Submission.schema.path('explainScore').options.select, false);
  assert.equal(REVIEW_ROW_FIELDS.split(/\s+/).includes('explainScore'), false);
  assert.equal('explainScore' in publicScoreView({ correctnessScore: 1, explainScore: 80 }), false);
});

// ------------------------------------------------- 3. an old number is cleared

test('a resubmission clears the mirrored quiz score', () => {
  const attempt = { code: NEW_CODE, language: 'python', testResults: [], passRate: 1, createdAt: new Date() };
  const { pipeline } = buildAttemptPushUpdate({}, attempt, 3);
  assert.ok('explainScore' in pipeline[0].$set, 'the resubmit write does not touch explainScore');
  assert.equal(pipeline[0].$set.explainScore, null);
});
