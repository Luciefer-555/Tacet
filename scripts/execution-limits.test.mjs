import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAcquireSlotUpdate, judge0MaxActiveRequests } from '../lib/executionSlotPolicy.ts';
import { isRateLimiterEnforced, RATE_LIMITER_NAMES } from '../lib/rateLimitMode.ts';
import { runRateLimitConfig } from '../lib/recoveryRateLimit.ts';

test('Judge0 active-request cap defaults to 8 and accepts 1-64', () => {
  assert.equal(judge0MaxActiveRequests({}), 8);
  assert.equal(judge0MaxActiveRequests({ JUDGE0_MAX_ACTIVE_REQUESTS: '20' }), 20);
  assert.equal(judge0MaxActiveRequests({ JUDGE0_MAX_ACTIVE_REQUESTS: '0' }), 8);
  assert.equal(judge0MaxActiveRequests({ JUDGE0_MAX_ACTIVE_REQUESTS: '65' }), 8);
});

test('slot acquire drops expired leases and only adds below the cap', () => {
  const now = new Date(1000);
  const [prune, add] = buildAcquireSlotUpdate('lease-1', now, new Date(2000), 3);
  assert.deepEqual(prune.$set.leases.$filter.cond, { $gt: ['$$this.expiresAt', now] });
  assert.deepEqual(add.$set.leases.$cond[0], { $lt: [{ $size: '$leases' }, 3] });
  assert.deepEqual(add.$set.leases.$cond[1].$concatArrays[1][0].id, { $literal: 'lease-1' });
});

test('Run has its own limiter, separate from Submit', () => {
  assert.ok(RATE_LIMITER_NAMES.includes('run'));
  assert.equal(isRateLimiterEnforced('run', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'run' }), true);
  assert.equal(isRateLimiterEnforced('submission', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'run' }), false);
  assert.deepEqual(runRateLimitConfig({}), { windowMs: 60_000, userMax: 20, ipMax: 120 });
  assert.deepEqual(runRateLimitConfig({ RUN_RATE_LIMIT_USER_MAX: '5', RUN_RATE_LIMIT_IP_MAX: '50', RUN_RATE_LIMIT_WINDOW_MS: '30000' }), { windowMs: 30_000, userMax: 5, ipMax: 50 });
});
