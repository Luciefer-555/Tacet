export const RATE_LIMITER_NAMES = ['challenge', 'notes-transcription', 'login', 'recovery', 'submission', 'run'] as const;
export type RateLimiterName = (typeof RATE_LIMITER_NAMES)[number];

// `recovery` groups registration, verification-resend, and credential-recovery limits.

function isTestRateLimitMode(env: NodeJS.ProcessEnv): boolean {
  // Next's dev server runs route handlers with NODE_ENV=development. Test
  // harnesses signal that mode by setting the allowlist, including to an
  // empty string when no limiter should be enforced.
  return env.NODE_ENV === 'test'
    || (env.NODE_ENV === 'development'
      && Object.prototype.hasOwnProperty.call(env, 'TACET_TEST_ENFORCE_RATE_LIMITS'));
}

/**
 * Test runs bypass normal rate limits by default. The test-only override is an
 * allowlist: it can turn selected limiters back on, never turn production
 * limits off. In a Next dev-server test run, the allowlist's presence
 * distinguishes the harness from ordinary local development.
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
