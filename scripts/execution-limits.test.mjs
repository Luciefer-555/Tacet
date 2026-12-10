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

test('authoring has its own budget, larger than a student Run and separate from it', async () => {
  const { authoringRateLimitConfig } = await import('../lib/recoveryRateLimit.ts');
  assert.ok(RATE_LIMITER_NAMES.includes('authoring'));

  // Enforcing one must never enforce the other: a test that pins down a student's
  // Run budget should not start failing mentor authoring.
  assert.equal(isRateLimiterEnforced('authoring', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'run' }), false);
  assert.equal(isRateLimiterEnforced('run', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'authoring' }), false);
  assert.equal(isRateLimiterEnforced('authoring', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'authoring' }), true);

  const authoring = authoringRateLimitConfig({});
  assert.deepEqual(authoring, { windowMs: 300_000, userMax: 40, ipMax: 400 });
  // Publishing several challenges in a sitting is ordinary work, so the authoring
  // budget has to be the more generous of the two.
  assert.ok(authoring.userMax > runRateLimitConfig({}).userMax);
  assert.deepEqual(
    authoringRateLimitConfig({ AUTHORING_RATE_LIMIT_USER_MAX: '7', AUTHORING_RATE_LIMIT_IP_MAX: '70', AUTHORING_RATE_LIMIT_WINDOW_MS: '1000' }),
    { windowMs: 1000, userMax: 7, ipMax: 70 },
  );
  // A nonsense value falls back to the default rather than removing the limit.
  assert.deepEqual(authoringRateLimitConfig({ AUTHORING_RATE_LIMIT_USER_MAX: '0' }).userMax, 40);
  assert.deepEqual(authoringRateLimitConfig({ AUTHORING_RATE_LIMIT_USER_MAX: 'lots' }).userMax, 40);
});

test('login limits: 10 failures per account+IP and 500 attempts per IP per 15 minutes, configurable', async () => {
  const { loginRateLimitConfig } = await import('../lib/recoveryRateLimit.ts');
  assert.deepEqual(loginRateLimitConfig({}), { failureMax: 10, failureWindowMs: 900_000, ipMax: 500, ipWindowMs: 900_000 });
  assert.deepEqual(
    loginRateLimitConfig({ LOGIN_FAILURE_MAX: '5', LOGIN_FAILURE_WINDOW_MS: '60000', LOGIN_IP_MAX: '1000', LOGIN_IP_WINDOW_MS: '120000' }),
    { failureMax: 5, failureWindowMs: 60_000, ipMax: 1000, ipWindowMs: 120_000 },
  );
});

test('challenge lookups: 30 per user and 600 per IP per 15 minutes, configurable', async () => {
  const { challengeRateLimitConfig } = await import('../lib/challengeRateLimitConfig.ts');
  assert.deepEqual(challengeRateLimitConfig({}), { windowMs: 900_000, userMax: 30, ipMax: 600 });
  assert.deepEqual(challengeRateLimitConfig({ CHALLENGE_RATE_LIMIT_USER_MAX: '10', CHALLENGE_RATE_LIMIT_IP_MAX: '100', CHALLENGE_RATE_LIMIT_WINDOW_MS: '60000' }), { windowMs: 60_000, userMax: 10, ipMax: 100 });
});
