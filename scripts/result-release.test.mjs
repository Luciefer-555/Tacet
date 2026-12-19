import test from 'node:test';
import assert from 'node:assert/strict';

import { isResultsReleased, rankNoticeEmail, rankingStateOf, withheldUntilRelease } from '../lib/resultRelease.ts';

test('results are a draft until a release date is recorded; a missing field is a draft', () => {
  assert.equal(isResultsReleased({}), false);
  assert.equal(isResultsReleased({ resultsReleasedAt: null }), false);
  assert.equal(isResultsReleased({ resultsReleasedAt: 'not a date' }), false);
  assert.equal(isResultsReleased({ resultsReleasedAt: new Date('2026-12-20T10:00:00Z') }), true);
  assert.equal(isResultsReleased(null), false);
});

const ranked = {
  _id: 's1', status: 'scored', aiScore: 81, rankingStatus: 'ranked', correctnessScore: 1, correctnessTier: 4,
};

test('a draft hides every ranking-derived field from the student', () => {
  const view = withheldUntilRelease(ranked, false);
  assert.equal(view.aiScore, null);
  assert.equal(view.status, 'submitted');
  assert.equal(view.rankingStatus, 'awaiting_release');
  assert.equal(view.resultsReleased, false);
  // Test results come from running the student's own code at Submit and stay.
  assert.equal(view.correctnessScore, 1);
  assert.equal(view.correctnessTier, 4);
});

test('a released result passes through unchanged', () => {
  const view = withheldUntilRelease(ranked, true);
  assert.equal(view.aiScore, 81);
  assert.equal(view.status, 'scored');
  assert.equal(view.rankingStatus, 'ranked');
  assert.equal(view.resultsReleased, true);
});

test('a draft does not invent a status for work that was never ranked', () => {
  const view = withheldUntilRelease({ status: 'failed_gate', rankingStatus: 'unranked', aiScore: null }, false);
  assert.equal(view.status, 'failed_gate');
  assert.equal(view.rankingStatus, 'unranked');
});

test('the ready email says ready to review and carries no result', () => {
  const email = rankNoticeEmail({ kind: 'ready', title: 'Reverse a list', appBaseUrl: 'https://tacet.example' });
  assert.match(email.subject, /ready to review/i);
  assert.match(email.body, /ready to review/i);
  assert.match(email.body, /https:\/\/tacet\.example\/problem-statements/);
  assert.match(email.body, /students cannot see/i);
  assert.doesNotMatch(`${email.subject}\n${email.body}`, /score|rank #|candidate|\d+%|tier/i);
});

test('the failure email says ranking failed and how to retry, and carries no result', () => {
  const email = rankNoticeEmail({ kind: 'failed', title: 'Reverse a list', appBaseUrl: 'https://tacet.example' });
  assert.match(email.subject, /could not finish/i);
  assert.match(email.body, /retry/i);
  assert.doesNotMatch(`${email.subject}\n${email.body}`, /score|candidate|\d+%/i);
});

test('the ranking state a reviewer sees', () => {
  const none = { ranked: 0, failed: 0, queued: 0, ranking: 0 };
  assert.equal(rankingStateOf({ runningJob: null, latestJob: null, counts: none }).state, 'not_ranked');
  assert.equal(rankingStateOf({ runningJob: { status: 'running' }, latestJob: null, counts: none }).state, 'running');
  assert.equal(rankingStateOf({ runningJob: null, latestJob: { status: 'done' }, counts: { ...none, ranked: 3 } }).state, 'ranked');

  const failedJob = rankingStateOf({
    runningJob: null, latestJob: { status: 'failed', error: 'Ranking service is unavailable. Try again shortly.' }, counts: { ...none, queued: 2 },
  });
  assert.equal(failedJob.state, 'failed');
  assert.equal(failedJob.error, 'Ranking service is unavailable. Try again shortly.');

  // Gave up on a submission after every retry: still a failure the reviewer must see.
  assert.equal(rankingStateOf({ runningJob: null, latestJob: { status: 'done' }, counts: { ...none, ranked: 2, failed: 1 } }).state, 'failed');
});

test('a student whose result is held as a draft is told it is ranked and waiting for release', async () => {
  const { rankingProgressLabel } = await import('../lib/rankingQueue.ts');
  assert.match(rankingProgressLabel('awaiting_release') ?? '', /release/i);
  assert.doesNotMatch(rankingProgressLabel('awaiting_release') ?? '', /score|\d/i);
});
