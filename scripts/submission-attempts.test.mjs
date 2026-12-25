import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignRanks, attemptsUsed, buildAttemptPushUpdate, maxAttemptsFor, statusForPassRate, studentSafeSubmission,
} from '../lib/submissionAttempts.ts';

test('attempt cap: coding default 3, per-challenge setting, timed and non-coding fixed at 1', () => {
  assert.equal(maxAttemptsFor({ problemFormat: 'coding' }), 3);
  assert.equal(maxAttemptsFor({ problemFormat: 'coding', maxAttempts: 5 }), 5);
  assert.equal(maxAttemptsFor({ problemFormat: 'coding', maxAttempts: 0 }), 3);
  assert.equal(maxAttemptsFor({ problemFormat: 'coding', maxAttempts: 99 }), 3);
  assert.equal(maxAttemptsFor({ problemFormat: 'coding', maxAttempts: 5, timeLimit: 30 }), 1);
  assert.equal(maxAttemptsFor({ problemFormat: 'open_ended', maxAttempts: 5 }), 1);
});

test('legacy submissions without an attempts array count as one attempt', () => {
  assert.equal(attemptsUsed(null), 0);
  assert.equal(attemptsUsed({}), 1);
  assert.equal(attemptsUsed({ attempts: [] }), 1);
  assert.equal(attemptsUsed({ attempts: [{}, {}] }), 2);
});

test('partial passes are rankable; zero passes stay unranked', () => {
  assert.equal(statusForPassRate(0.5), 'submitted');
  assert.equal(statusForPassRate(1), 'submitted');
  assert.equal(statusForPassRate(0), 'failed_gate');
});

test('resubmit update is capped and treats client values as literals', () => {
  const attempt = { code: '$where', language: 'python', testResults: [], passRate: 0.5, createdAt: new Date(0) };
  const { filter, pipeline } = buildAttemptPushUpdate({ problemId: 'p', studentId: 's' }, attempt, 3);
  assert.equal(filter.problemId, 'p');
  assert.deepEqual(filter.$expr.$lt[1], 3);
  const set = pipeline[0].$set;
  assert.deepEqual(set.code.$cond[1], { $literal: '$where' });
  assert.deepEqual(set.attempts.$concatArrays[1][0].$mergeObjects[0], { $literal: attempt });
  // Strictly greater: an equal pass rate keeps the earlier best attempt.
  assert.equal(set.code.$cond[0].$gt[0], 0.5);
});

test('student view strips hidden-case details from best result and every attempt', () => {
  const hidden = { input: 'secret in', expectedOutput: 'secret out', actualOutput: 'x', passed: false, hidden: true };
  const visible = { input: 'a', expectedOutput: 'b', actualOutput: 'b', passed: true, hidden: false };
  const safe = studentSafeSubmission({
    _id: '1', code: 'c', testResults: [visible, hidden], aiFlags: ['copied'], rankStale: true, aiRationale: 'mentions a classmate',
    attempts: [{ attemptNo: 1, code: 'c', language: 'python', passRate: 0.5, testResults: [visible, hidden] }],
  });
  const text = JSON.stringify(safe);
  assert.ok(!text.includes('secret'), 'hidden input/output must not reach students');
  assert.equal(safe.aiFlags, undefined);
  assert.equal(safe.rankStale, undefined);
  assert.equal(safe.aiRationale, undefined, 'the rationale is written with classmates code in the prompt');
  assert.deepEqual(safe.attempts[0].testResults[1], { passed: false, hidden: true });
  assert.equal(safe.testResults[0].expectedOutput, 'b');
});

test('a student never receives who shortlisted them or when, not even as an empty field', () => {
  for (const shortlistedAt of [new Date(), null]) {
    const safe = studentSafeSubmission({ _id: '1', code: 'c', testResults: [], shortlistedAt, shortlistedBy: shortlistedAt && 'reviewer-id' });
    assert.equal('shortlistedAt' in safe, false);
    assert.equal('shortlistedBy' in safe, false);
  }
});

test('a student is told their ranking is running, but not how we schedule it', () => {
  const safe = studentSafeSubmission({
    _id: '1', code: 'c', testResults: [],
    rankingStatus: 'queued', rankingAttempts: 3, rankingRetryAt: new Date('2026-12-09T12:00:00.000Z'),
  });
  assert.equal(safe.rankingStatus, 'queued', 'the student sees that ranking is still in progress');
  assert.equal(safe.rankingAttempts, undefined, 'how many times we retried is ours');
  assert.equal(safe.rankingRetryAt, undefined, 'and so is when we next will');
});

test('ranked list numbers only rankable submissions in server order', () => {
  const coding = assignRanks([
    { id: 'a', correctnessScore: 1, status: 'scored' },
    { id: 'b', correctnessScore: 0.5, status: 'submitted' },
    { id: 'c', correctnessScore: 0, status: 'failed_gate' },
  ], true);
  assert.deepEqual(coding.map((s) => s.rank), [1, 2, null]);
  const openEnded = assignRanks([{ status: 'scored' }, { status: 'submitted' }], false);
  assert.deepEqual(openEnded.map((s) => s.rank), [1, null]);
});

test('ranks continue across pages and page parameters are validated', async () => {
  const { parseReviewPage, REVIEW_ROW_FIELDS } = await import('../lib/reviewPaging.ts');
  const page2 = assignRanks([{ correctnessScore: 0.5 }, { correctnessScore: 0 }], true, 50);
  assert.deepEqual(page2.map((s) => s.rank), [51, null]);
  assert.deepEqual(parseReviewPage(new URLSearchParams()), { page: 1, pageSize: 50 });
  assert.deepEqual(parseReviewPage(new URLSearchParams('page=3&pageSize=20')), { page: 3, pageSize: 20 });
  assert.equal(parseReviewPage(new URLSearchParams('pageSize=101')), null);
  assert.equal(parseReviewPage(new URLSearchParams('page=0')), null);
  assert.equal(parseReviewPage(new URLSearchParams('page=abc')), null);
  for (const heavy of ['code', 'testResults', 'attempts', 'content']) {
    assert.ok(!REVIEW_ROW_FIELDS.split(' ').includes(heavy), `${heavy} must load on demand`);
  }
});

test('best attempt after re-grading: highest pass rate, earliest on ties', async () => {
  const { bestAttemptOf } = await import('../lib/submissionAttempts.ts');
  const at = (attemptNo, passRate, minute) => ({ attemptNo, passRate, createdAt: new Date(Date.UTC(2026, 10, 30, 10, minute)) });
  assert.equal(bestAttemptOf([at(1, 0.5, 0), at(2, 1, 5), at(3, 1, 9)]).attemptNo, 2);
  assert.equal(bestAttemptOf([at(1, 0.5, 0), at(2, 0.5, 5)]).attemptNo, 1);
  assert.equal(bestAttemptOf([at(1, 0, 0)]).attemptNo, 1);
  assert.equal(bestAttemptOf([]), null);
});
