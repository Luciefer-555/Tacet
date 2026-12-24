import assert from 'node:assert/strict';
import { test } from 'node:test';

import ExplainSession from '../models/explainSession.ts';
import Problem from '../models/problem.ts';
import RankJob from '../models/rankJob.ts';
import Submission from '../models/submission.ts';
import User from '../models/user.ts';

// Imported modules read these at load time; nothing connects. Placeholders only.
for (const name of ['MONGODB_URI', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD', 'RANKING_SERVICE_SECRET']) {
  process.env[name] ??= name === 'MONGODB_URI' ? 'mongodb://127.0.0.1:1/test' : name === 'NEO4J_URI' ? 'bolt://127.0.0.1:1' : 'test-only';
}
const { aiScoreBand, finalRankingOrder, publicScoreView } = await import('../lib/correctnessTier.ts');
const { explainCodeHash, loadOwnerExplainRows, openStudentRound, submitStudentAnswers } = await import('../lib/explainStore.ts');
const { startRankJob } = await import('../lib/rankingJobs.ts');
const { RANKED_EXPORT_HEADER, rankedListCsv } = await import('../lib/rankedExport.ts');
const { REVIEW_ROW_FIELDS } = await import('../lib/reviewPaging.ts');
const { SKILL_AXES, buildSkillProfile } = await import('../lib/skillProfile.ts');
const { buildAttemptPushUpdate } = await import('../lib/submissionAttempts.ts');
const { buildQuestions } = await import('../lib/explainYourCode.ts');

/**
 * The explain-your-code quiz asks questions that can be wrong and grades them by
 * keyword. Until it is rebuilt its number must change nothing and be shown to
 * nobody, and it must never outlive the code it was asked about.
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

const answeredSession = (extra = {}) => ({
  _id: 'session1',
  studentId: STUDENT_ID,
  codeHash: explainCodeHash(OLD_CODE),
  questions: [{ id: 'loop-3', prompt: 'Line 3 of your solution reads a loop.', line: 3, expectedTerms: [['each']] }],
  answers: [{ questionId: 'loop-3', answer: 'It adds each number.', score: 100 }],
  score: 100,
  answeredAt: new Date('2026-12-02T00:00:00Z'),
  createdAt: new Date('2026-12-02T00:00:00Z'),
  ...extra,
});

test('neither the student nor the owner is sent a quiz score', async (context) => {
  context.mock.method(ExplainSession, 'findOne', () => query(answeredSession()));
  context.mock.method(ExplainSession, 'find', () => query([answeredSession()]));
  context.mock.method(User, 'find', () => query([{ _id: STUDENT_ID, username: 'Asha' }]));
  context.mock.method(Submission, 'findOne', () => query({ _id: 'sub1', code: OLD_CODE, language: 'python' }));
  context.mock.method(Submission, 'find', () => query([{ studentId: STUDENT_ID, code: OLD_CODE }]));

  const round = await openStudentRound(PROBLEM_ID, STUDENT_ID);
  assert.equal(round.status, 'answered');
  assert.equal('score' in round, false);

  const [row] = await loadOwnerExplainRows({ _id: PROBLEM_ID });
  assert.equal('score' in row, false);
  assert.equal(row.answers.some((entry) => 'score' in entry), false);
  assert.equal(row.codeChanged, false);
});

// ------------------------------------------------- 3. tied to the code

test('a resubmission clears the mirrored quiz score', () => {
  const attempt = { code: NEW_CODE, language: 'python', testResults: [], passRate: 1, createdAt: new Date() };
  const { pipeline } = buildAttemptPushUpdate({}, attempt, 3);
  assert.ok('explainScore' in pipeline[0].$set, 'the resubmit write does not touch explainScore');
  assert.equal(pipeline[0].$set.explainScore, null);
});

test('changed code starts a fresh quiz and keeps the old answers', async (context) => {
  let update;
  context.mock.method(ExplainSession, 'findOne', () => query(answeredSession()));
  context.mock.method(ExplainSession, 'updateOne', async (_filter, change) => { update = change; return { modifiedCount: 1 }; });
  context.mock.method(Submission, 'findOne', () => query({ _id: 'sub1', code: NEW_CODE, language: 'python' }));

  const round = await openStudentRound(PROBLEM_ID, STUDENT_ID);
  assert.equal(round.status, 'open');
  assert.deepEqual(round.answers, []);
  assert.ok(round.questions.some((question) => question.prompt.includes('sorted(nums)')), 'questions are about the new code');
  assert.equal(update.$set.codeHash, explainCodeHash(NEW_CODE));
  assert.equal(update.$set.score, null);
  assert.equal(update.$set.answeredAt, null);
  assert.equal(update.$push.previous.answers[0].answer, 'It adds each number.');
});

test('answers to questions about replaced code are refused', async (context) => {
  let writes = 0;
  context.mock.method(ExplainSession, 'findOne', () => query(answeredSession({ answeredAt: null, answers: [] })));
  context.mock.method(ExplainSession, 'updateOne', async () => { writes += 1; return { modifiedCount: 1 }; });
  context.mock.method(Submission, 'findOne', () => query({ _id: 'sub1', code: NEW_CODE, language: 'python' }));

  const outcome = await submitStudentAnswers(PROBLEM_ID, STUDENT_ID, [{ questionId: 'loop-3', answer: 'It adds each number.' }]);
  assert.deepEqual(outcome, { ok: false, reason: 'code_changed' });
  assert.equal(writes, 0);
});

test('a round from before code hashes is kept only if the code has not been resubmitted since', async (context) => {
  const legacy = answeredSession({ codeHash: undefined, questions: buildQuestions(OLD_CODE, 'python') });
  let submittedAt = new Date('2026-12-01T00:00:00Z');
  context.mock.method(ExplainSession, 'findOne', () => query(legacy));
  context.mock.method(ExplainSession, 'updateOne', async () => ({ modifiedCount: 1 }));
  context.mock.method(Submission, 'findOne', () => query({ _id: 'sub1', code: OLD_CODE, language: 'python', submittedAt }));

  assert.equal((await openStudentRound(PROBLEM_ID, STUDENT_ID)).status, 'answered');
  submittedAt = new Date('2026-12-03T00:00:00Z');
  assert.equal((await openStudentRound(PROBLEM_ID, STUDENT_ID)).status, 'open');
});

test('the owner is told when the answers are about code since replaced', async (context) => {
  context.mock.method(ExplainSession, 'find', () => query([answeredSession()]));
  context.mock.method(User, 'find', () => query([{ _id: STUDENT_ID, username: 'Asha' }]));
  context.mock.method(Submission, 'find', () => query([{ studentId: STUDENT_ID, code: NEW_CODE }]));

  const [row] = await loadOwnerExplainRows({ _id: PROBLEM_ID });
  assert.equal(row.codeChanged, true);
});

test('the owner still reads earlier answers after a fresh quiz has opened', async (context) => {
  const earlier = answeredSession();
  const reopened = answeredSession({
    codeHash: explainCodeHash(NEW_CODE),
    answers: [],
    answeredAt: null,
    previous: [{ codeHash: earlier.codeHash, questions: earlier.questions, answers: earlier.answers, answeredAt: earlier.answeredAt }],
  });
  let filter;
  context.mock.method(ExplainSession, 'find', (value) => { filter = value; return query([reopened]); });
  context.mock.method(User, 'find', () => query([{ _id: STUDENT_ID, username: 'Asha' }]));
  context.mock.method(Submission, 'find', () => query([{ studentId: STUDENT_ID, code: NEW_CODE, language: 'python' }]));

  const rows = await loadOwnerExplainRows({ _id: PROBLEM_ID });
  assert.ok(JSON.stringify(filter).includes('previous.0'), 'reopened rounds are read too');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].codeChanged, true);
  assert.equal(rows[0].answers[0].answer, 'It adds each number.');
  assert.doesNotMatch(JSON.stringify(rows), /expectedTerms|score/);
});

test('a round from before code hashes is replaced when its questions are not about the stored code', async (context) => {
  // A regrade can put older code back, leaving submittedAt before the round opened.
  context.mock.method(ExplainSession, 'findOne', () => query(answeredSession({ codeHash: undefined })));
  context.mock.method(ExplainSession, 'updateOne', async () => ({ modifiedCount: 1 }));
  context.mock.method(Submission, 'findOne', () => query({ _id: 'sub1', code: NEW_CODE, language: 'python', submittedAt: new Date('2026-12-01T00:00:00Z') }));

  assert.equal((await openStudentRound(PROBLEM_ID, STUDENT_ID)).status, 'open');
});
