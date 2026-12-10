import test from 'node:test';
import assert from 'node:assert/strict';

import {
  paceSchedule,
  queueAccounting,
  drainReport,
} from '../lib/rankingLoad.ts';
import { retryGuidance, RETRY_GUIDANCE } from '../lib/retryGuidance.ts';

// ---------------------------------------------------------------- pacing

test('inside the limit nothing waits', () => {
  const schedule = paceSchedule({ calls: 40, perMinute: 40 });
  assert.equal(schedule.waves, 1);
  assert.equal(schedule.estimatedSeconds, 0);
});

test('past the limit the calls are paced into waves, not refused', () => {
  // 50 submissions at two model calls each is 100 calls; 40 a minute is three
  // waves, so the last one starts two minutes in.
  const schedule = paceSchedule({ calls: 100, perMinute: 40 });
  assert.equal(schedule.waves, 3);
  assert.equal(schedule.estimatedSeconds, 120);
});

test('a limit of zero or less is refused rather than dividing by zero', () => {
  assert.throws(() => paceSchedule({ calls: 10, perMinute: 0 }), /per minute/);
  assert.throws(() => paceSchedule({ calls: 10, perMinute: -1 }), /per minute/);
});

test('no calls means no waves and no wait', () => {
  const schedule = paceSchedule({ calls: 0, perMinute: 40 });
  assert.equal(schedule.waves, 0);
  assert.equal(schedule.estimatedSeconds, 0);
});

// ------------------------------------------------------------- accounting

test('every submission accounted for is no loss', () => {
  const accounting = queueAccounting({ ranked: 48, queued: 1, failed: 1 }, 50);
  assert.equal(accounting.accountedFor, 50);
  assert.equal(accounting.lost, 0);
  assert.equal(accounting.complete, false, 'two are still unresolved, so the drain is not complete');
});

test('a submission that is in no state at all is reported as lost', () => {
  const accounting = queueAccounting({ ranked: 47, queued: 0, failed: 0 }, 50);
  assert.equal(accounting.lost, 3);
  assert.equal(accounting.complete, false);
});

test('a finished drain is complete only when nothing is still queued', () => {
  assert.equal(queueAccounting({ ranked: 50 }, 50).complete, true);
  assert.equal(queueAccounting({ ranked: 49, failed: 1 }, 50).complete, true);
  assert.equal(queueAccounting({ ranked: 49, ranking: 1 }, 50).complete, false);
  assert.equal(queueAccounting({ ranked: 49, unranked: 1 }, 50).complete, false);
});

test('more rows than expected is a fault too, not a negative loss', () => {
  const accounting = queueAccounting({ ranked: 52 }, 50);
  assert.equal(accounting.lost, 0);
  assert.equal(accounting.unexpected, 2);
});

test('the drain report carries the numbers a load test has to state', () => {
  const report = drainReport({
    submissions: 50,
    counts: { ranked: 50 },
    startedAt: 1000,
    finishedAt: 151_000,
    modelCalls: 100,
    perMinute: 40,
  });

  assert.equal(report.submissions, 50);
  assert.equal(report.drainedSeconds, 150);
  assert.equal(report.lost, 0);
  assert.equal(report.complete, true);
  assert.equal(report.modelCalls, 100);
  // 100 calls at 40 a minute cannot finish faster than two minutes of waiting.
  assert.equal(report.pacedWaves, 3);
  assert.ok(report.drainedSeconds >= report.pacingFloorSeconds,
    'a drain faster than the rate limit allows would mean the limit was not applied');
});

test('a drain that lost a submission says so even when it looks finished', () => {
  const report = drainReport({
    submissions: 50,
    counts: { ranked: 49 },
    startedAt: 0,
    finishedAt: 10_000,
    modelCalls: 98,
    perMinute: 40,
  });
  assert.equal(report.lost, 1);
  assert.equal(report.complete, false);
});

// --------------------------------------------------------- student messages

test('a rate-limited submission tells the student to wait, in their words', () => {
  const guidance = retryGuidance({ status: 429 });
  assert.equal(guidance.kind, 'wait');
  assert.match(guidance.message, /moment/i);
  // Not an error, and not a number the student has to interpret.
  assert.ok(!/429|rate.?limit|quota/i.test(guidance.message), guidance.message);
});

test('a busy code runner is a wait, not a failure', () => {
  const guidance = retryGuidance({ status: 503, code: 'EXECUTION_BUSY' });
  assert.equal(guidance.kind, 'wait');
  assert.match(guidance.message, /moment|few seconds/i);
  assert.ok(!/503|busy runner|judge0/i.test(guidance.message), guidance.message);
});

test('a full ranking queue is a wait, and says the work is safe', () => {
  const guidance = retryGuidance({ status: 503, code: 'RANKING_QUEUE_FULL' });
  assert.equal(guidance.kind, 'wait');
  assert.match(guidance.message, /saved|safe|kept/i, 'a student whose work might be lost will resubmit');
});

test('the server never gets to choose the sentence the student reads', () => {
  const guidance = retryGuidance({
    status: 429,
    error: 'ECONNRESET at RateLimiter.take (/srv/lib/rateLimit.js:88:12)',
  });
  assert.ok(!guidance.message.includes('ECONNRESET'));
  assert.ok(!guidance.message.includes('/srv/'));
  assert.ok(Object.values(RETRY_GUIDANCE).some((entry) => entry.message === guidance.message),
    'the message must be one of ours');
});

test('anything that is not a wait returns null, so the normal error path still runs', () => {
  assert.equal(retryGuidance({ status: 200 }), null);
  assert.equal(retryGuidance({ status: 400, error: 'Bad request.' }), null);
  assert.equal(retryGuidance({ status: 403 }), null);
  assert.equal(retryGuidance({ status: 500, error: 'Internal error' }), null);
  assert.equal(retryGuidance({}), null);
});

test('a 503 with no code is still a wait, because the student can only wait', () => {
  const guidance = retryGuidance({ status: 503 });
  assert.equal(guidance.kind, 'wait');
});

test('every message we might show is a plain sentence a student can act on', () => {
  for (const [name, entry] of Object.entries(RETRY_GUIDANCE)) {
    assert.equal(entry.kind, 'wait', `${name} is not a wait`);
    assert.match(entry.message, /^[A-Z].*\.$/s, `${name} is not a sentence: ${entry.message}`);
    assert.ok(entry.message.length <= 160, `${name} is too long to read in a toast`);
    assert.ok(!/[0-9]{3}|error|failed|exception|null|undefined/i.test(entry.message),
      `${name} reads like a server error: ${entry.message}`);
  }
});
