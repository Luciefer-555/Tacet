export const RATE_LIMITER_NAMES = ['challenge', 'notes-transcription', 'login', 'recovery'] as const;
export type RateLimiterName = (typeof RATE_LIMITER_NAMES)[number];

// `recovery` groups registration, verification-resend, and credential-recovery limits.

/**
 * Test runs bypass normal rate limits by default. The test-only override is an
 * allowlist: it can turn selected limiters back on, never turn production
 * limits off, and is ignored unless the server process itself is in test mode.
 */
export function isRateLimiterEnforced(name: RateLimiterName, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV !== 'test') return false;
  const requested = new Set((env.TACET_TEST_ENFORCE_RATE_LIMITS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean));
  return requested.has(name);
}

export function shouldBypassRateLimits(name: RateLimiterName, env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'test' && !isRateLimiterEnforced(name, env);
}
