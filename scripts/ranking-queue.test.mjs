import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_RANKING_ATTEMPTS,
  RANKING_BACKOFF_SECONDS,
  RANKING_STATUSES,
  isRankingInProgress,
  nextRankingRetryAt,
  rankingProgressLabel,
  rankingStatusAfterFailure,
  rankingStatusWritesForJobEnd,
  rankingStatusWritesForJobStart,
  submissionsDueForRanking,
} from '../lib/rankingQueue.ts';

/**
 * The ranking queue (load work, part 1).
 *
 * Grading stays synchronous: a student gets their pass rate from the runner at
 * once. AI ranking is the slow, rate-limited part, so it moves to a queue with
 * a status per submission, and a submission is never lost — a failure or a rate
 * limit puts it back in the queue with a longer wait.
 */

const now = new Date('2026-12-09T12:00:00.000Z');
const at = (seconds) => new Date(now.getTime() + seconds * 1000);

test('the statuses are the four the views have to show, plus unranked, judge_failed and ai_unavailable', () => {
  assert.deepEqual(RANKING_STATUSES, ['unranked', 'queued', 'ranking', 'ranked', 'failed', 'judge_failed', 'ai_unavailable']);
});

test('queued and ranking are in progress; the rest are not', () => {
  assert.equal(isRankingInProgress('queued'), true);
  assert.equal(isRankingInProgress('ranking'), true);
  assert.equal(isRankingInProgress('ranked'), false);
  assert.equal(isRankingInProgress('failed'), false);
  assert.equal(isRankingInProgress('unranked'), false);
  assert.equal(isRankingInProgress(undefined), false, 'a submission from before this feature is not stuck');
});

test('a student and a reviewer are told the same thing in plain words', () => {
  assert.match(rankingProgressLabel('queued'), /in progress|waiting|queue/i);
  assert.match(rankingProgressLabel('ranking'), /in progress/i);
  assert.equal(rankingProgressLabel('ranked'), null, 'nothing to say once it is done');
  assert.equal(rankingProgressLabel('unranked'), null);
  assert.match(rankingProgressLabel('failed'), /again|retry|could not/i);
});

test('the backoff grows and is capped', () => {
  assert.ok(RANKING_BACKOFF_SECONDS.length >= 3);
  for (let index = 1; index < RANKING_BACKOFF_SECONDS.length; index += 1) {
    assert.ok(RANKING_BACKOFF_SECONDS[index] > RANKING_BACKOFF_SECONDS[index - 1]);
  }
  assert.ok(RANKING_BACKOFF_SECONDS[0] >= 10, 'the first retry is not immediate');

  const first = nextRankingRetryAt(0, now);
  assert.equal(first.getTime(), at(RANKING_BACKOFF_SECONDS[0]).getTime());
  const third = nextRankingRetryAt(2, now);
  assert.equal(third.getTime(), at(RANKING_BACKOFF_SECONDS[2]).getTime());

  // Past the end of the table the wait stops growing rather than exploding.
  const last = RANKING_BACKOFF_SECONDS[RANKING_BACKOFF_SECONDS.length - 1];
  assert.equal(nextRankingRetryAt(99, now).getTime(), at(last).getTime());
});

test('a failure requeues the submission until the attempts run out', () => {
  const requeued = rankingStatusAfterFailure(0, now);
  assert.equal(requeued.rankingStatus, 'queued', 'a failed ranking never loses the submission');
  assert.equal(requeued.rankingAttempts, 1);
  assert.ok(requeued.rankingRetryAt > now);

  const nearlyDone = rankingStatusAfterFailure(MAX_RANKING_ATTEMPTS - 1, now);
  assert.equal(nearlyDone.rankingStatus, 'queued');

  const givenUp = rankingStatusAfterFailure(MAX_RANKING_ATTEMPTS, now);
  assert.equal(givenUp.rankingStatus, 'failed', 'it stops retrying eventually, and says so');
  assert.equal(givenUp.rankingRetryAt, null);
  assert.ok(MAX_RANKING_ATTEMPTS >= 3 && MAX_RANKING_ATTEMPTS <= 10);
});

test('only submissions whose wait has passed are picked up', () => {
  const rows = [
    { _id: 'a', rankingStatus: 'queued', rankingRetryAt: null },
    { _id: 'b', rankingStatus: 'queued', rankingRetryAt: at(-5) },
    { _id: 'c', rankingStatus: 'queued', rankingRetryAt: at(600) },
    { _id: 'd', rankingStatus: 'ranking', rankingRetryAt: null },
    { _id: 'e', rankingStatus: 'ranked', rankingRetryAt: null },
    { _id: 'f', rankingStatus: 'failed', rankingRetryAt: null },
    { _id: 'g', rankingStatus: 'unranked', rankingRetryAt: null },
  ];
  const due = submissionsDueForRanking(rows, now).map((row) => row._id);
  assert.deepEqual(due, ['a', 'b', 'g'], 'queued and due, or never ranked at all');

  // A reviewer pressing the button means now, including the given-up ones.
  const manual = submissionsDueForRanking(rows, now, { manual: true }).map((row) => row._id);
  assert.deepEqual(manual, ['a', 'b', 'c', 'f', 'g']);
  assert.ok(!manual.includes('d'), 'one already being ranked belongs to a live job');
  assert.ok(!manual.includes('e'), 'and a ranked one is finished');
});

test('starting a job marks its submissions as ranking', () => {
  const writes = rankingStatusWritesForJobStart(['s1', 's2'], now);
  assert.equal(writes.length, 2);
  for (const write of writes) {
    assert.equal(write.updateOne.update.$set.rankingStatus, 'ranking');
    assert.equal(write.updateOne.update.$set.rankingRetryAt, null);
    // Guarded, so a late write cannot drag a finished submission back.
    assert.ok(['queued', 'unranked', 'failed'].every((status) => write.updateOne.filter.rankingStatus.$in.includes(status)));
  }
});

test('a finished job marks the scored ones ranked and requeues the rest', () => {
  const writes = rankingStatusWritesForJobEnd(['s1', 's2', 's3'], ['s1', 's3'], now, { s2: 1 });
  const byId = new Map(writes.map((write) => [String(write.updateOne.filter._id), write.updateOne.update.$set]));

  assert.equal(byId.get('s1').rankingStatus, 'ranked');
  assert.equal(byId.get('s1').rankingRetryAt, null);
  assert.equal(byId.get('s3').rankingStatus, 'ranked');

  // s2 came back with no result: it is not lost, it goes round again.
  assert.equal(byId.get('s2').rankingStatus, 'queued');
  assert.equal(byId.get('s2').rankingAttempts, 2);
  assert.ok(byId.get('s2').rankingRetryAt > now);
});

test('a job that failed outright requeues everything it was given', () => {
  const writes = rankingStatusWritesForJobEnd(['s1', 's2'], [], now, {});
  assert.equal(writes.length, 2);
  for (const write of writes) {
    assert.equal(write.updateOne.update.$set.rankingStatus, 'queued');
    assert.equal(write.updateOne.update.$set.rankingAttempts, 1);
  }
});

test('a submission that has already run out of attempts ends as failed, not requeued for ever', () => {
  const writes = rankingStatusWritesForJobEnd(['s1'], [], now, { s1: MAX_RANKING_ATTEMPTS });
  assert.equal(writes[0].updateOne.update.$set.rankingStatus, 'failed');
});

test('a submission the service deferred to the next chunk is requeued at once without spending an attempt', () => {
  const sentAt = new Date('2026-12-09T09:00:00.000Z');
  const writes = rankingStatusWritesForJobEnd(['a', 'b', 'c'], ['a'], now, { b: 2, c: 0 }, [], { b: sentAt }, ['b', 'c']);
  const byId = Object.fromEntries(writes.map((write) => [write.updateOne.filter._id, write.updateOne]));
  assert.equal(byId.a.update.$set.rankingStatus, 'ranked');
  assert.deepEqual(byId.b.update.$set, { rankingStatus: 'queued', rankingRetryAt: null }, 'no back-off and no attempt used');
  assert.equal(byId.b.filter.submittedAt.getTime(), sentAt.getTime(), 'a better resubmit during the job keeps its own state');
  assert.deepEqual(byId.c.update.$set, { rankingStatus: 'queued', rankingRetryAt: null });
});

test('a deferred id that also came back with a score is ranked, not requeued', () => {
  const writes = rankingStatusWritesForJobEnd(['a'], ['a'], now, {}, [], {}, ['a']);
  assert.equal(writes[0].updateOne.update.$set.rankingStatus, 'ranked');
});

test('the owner is told how many of the batch are ranked so far', async () => {
  const { rankedProgressText } = await import('../lib/resultRelease.ts');
  assert.equal(rankedProgressText({ ranked: 12, total: 30 }), '12 of 30 ranked');
  assert.equal(rankedProgressText({ ranked: 0, total: 0 }), null, 'nothing to rank says nothing');
  assert.equal(rankedProgressText(undefined), null);
});
