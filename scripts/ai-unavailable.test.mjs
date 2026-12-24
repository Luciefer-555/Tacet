import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_JUDGE_ATTEMPTS,
  RANKING_STATUSES,
  nextRankingRetryAt,
  rankingProgressLabel,
  rankingStatusWritesForJobEnd,
  rankingStatusWritesForJobStart,
  submissionsDueForRanking,
} from '../lib/rankingQueue.ts';
import { rankingProgressOf, rankingStateOf } from '../lib/resultRelease.ts';
import { finalRankingOrder } from '../lib/correctnessTier.ts';
import { studentSafeSubmission } from '../lib/submissionAttempts.ts';

/**
 * A submission the AI judge cannot score is retried automatically, and after
 * MAX_JUDGE_ATTEMPTS failed attempts it is "AI review unavailable" (D-65): never
 * a score, never 0, its test tier kept, sorted after the scored submissions in
 * that tier, no band for the student, and no longer a block on the release.
 */

const now = new Date('2026-12-23T12:00:00.000Z');
const at = (seconds) => new Date(now.getTime() + seconds * 1000);
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

const judgeEnd = (judgeAttempts) => {
  const [write] = rankingStatusWritesForJobEnd([B], [], now, {}, [B], {}, [], { [B]: judgeAttempts });
  return write.updateOne.update.$set;
};

test('ai_unavailable is a status of its own, reached after three judge failures', () => {
  assert.ok(RANKING_STATUSES.includes('ai_unavailable'));
  assert.equal(MAX_JUDGE_ATTEMPTS, 3);
});

test('the first and second judge failures wait out a back-off for the next automatic attempt', () => {
  assert.deepEqual(judgeEnd(0), { rankingStatus: 'judge_failed', judgeAttempts: 1, rankingRetryAt: nextRankingRetryAt(0, now) });
  assert.deepEqual(judgeEnd(1), { rankingStatus: 'judge_failed', judgeAttempts: 2, rankingRetryAt: nextRankingRetryAt(1, now) });
});

test('the third judge failure is AI review unavailable, with no retry scheduled', () => {
  assert.deepEqual(judgeEnd(2), { rankingStatus: 'ai_unavailable', judgeAttempts: 3, rankingRetryAt: null });
  assert.deepEqual(judgeEnd(7), { rankingStatus: 'ai_unavailable', judgeAttempts: 8, rankingRetryAt: null },
    'a failed manual retry of an unavailable one stays unavailable');
});

test('a judge failure is picked up by the sweep once its wait has passed; an unavailable one only by a person', () => {
  const rows = [
    { _id: 'waiting', rankingStatus: 'judge_failed', rankingRetryAt: at(60) },
    { _id: 'due', rankingStatus: 'judge_failed', rankingRetryAt: at(-1) },
    { _id: 'unavailable', rankingStatus: 'ai_unavailable', rankingRetryAt: null },
  ];
  assert.deepEqual(submissionsDueForRanking(rows, now).map((row) => row._id), ['due']);
  assert.deepEqual(submissionsDueForRanking(rows, now, { manual: true }).map((row) => row._id), ['waiting', 'due', 'unavailable']);
  const [start] = rankingStatusWritesForJobStart([A]);
  assert.ok(start.updateOne.filter.rankingStatus.$in.includes('ai_unavailable'), 'Retry ranking can start it');
});

test('the student and the owner are told the AI review is unavailable and the test result stands', () => {
  const label = rankingProgressLabel('ai_unavailable');
  assert.match(label, /AI review unavailable/);
  assert.match(label, /test result/i);
  assert.match(rankingProgressLabel('judge_failed'), /try again/i);
});

test('only unavailable submissions left: the challenge reads as ranked, so the owner can release', () => {
  const counts = { ranked: 4, failed: 0, queued: 0, ranking: 0, judgeFailed: 0, aiUnavailable: 2 };
  assert.equal(rankingStateOf({ runningJob: null, latestJob: { status: 'done' }, counts }).state, 'ranked');
  assert.deepEqual(rankingProgressOf(counts), { ranked: 4, total: 6 });
});

test('an unavailable submission keeps its tier and sorts after the scored ones in it', () => {
  const day = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00Z`;
  const rows = [
    { _id: 'unavailable', correctnessTier: 4, aiScore: null, rankingStatus: 'ai_unavailable', submittedAt: day(1) },
    { _id: 'scored-low', correctnessTier: 4, aiScore: 30, submittedAt: day(9) },
    { _id: 'lower-tier', correctnessTier: 2, aiScore: 100, submittedAt: day(1) },
  ];
  assert.deepEqual(finalRankingOrder(rows).map((row) => row._id), ['scored-low', 'unavailable', 'lower-tier']);
});

test('a student whose AI review is unavailable sees the tier and no band', () => {
  const view = studentSafeSubmission({ _id: 's', status: 'submitted', correctnessScore: 1, correctnessTier: 4,
    aiScore: null, rankingStatus: 'ai_unavailable', judgeAttempts: 3, testResults: [], attempts: [] });
  assert.equal(view.aiScoreBand, null);
  assert.equal(view.correctnessTier, 4);
  assert.ok(!('aiScore' in view));
  assert.ok(!('judgeAttempts' in view), 'the attempt count is our scheduling, not theirs');
});
