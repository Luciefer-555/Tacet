export const RATE_LIMITER_NAMES = ['challenge', 'notes-transcription', 'login', 'recovery'] as const;
export type RateLimiterName = (typeof RATE_LIMITER_NAMES)[number];

// `recovery` groups registration, verification-resend, and credential-recovery limits.

function isTestRateLimitMode(env: NodeJS.ProcessEnv): boolean {
  // Next's dev server compiles route handlers with NODE_ENV=development even
  // when the API harness starts it with NODE_ENV=test. The harness allowlist
  // is only supplied by test runners, so honor it in that dev-server case.
  return env.NODE_ENV === 'test'
    || (env.NODE_ENV === 'development' && env.TACET_TEST_ENFORCE_RATE_LIMITS !== undefined);
}

/**
 * Test runs bypass normal rate limits by default. The test-only override is an
 * allowlist: it can turn selected limiters back on, never turn production
 * limits off, and is ignored unless the server process itself is in test mode.
 */
export function isRateLimiterEnforced(name: RateLimiterName, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isTestRateLimitMode(env)) return false;
  const requested = new Set((env.TACET_TEST_ENFORCE_RATE_LIMITS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean));
  return requested.has(name);
}

export function shouldBypassRateLimits(name: RateLimiterName, env: NodeJS.ProcessEnv = process.env): boolean {
  return isTestRateLimitMode(env) && !isRateLimiterEnforced(name, env);
}
