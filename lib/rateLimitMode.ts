export const RATE_LIMITER_NAMES = ['challenge', 'login', 'signup', 'recovery', 'token', 'submission', 'run', 'authoring', 'assistant', 'integrity', 'pacman'] as const;
export type RateLimiterName = (typeof RATE_LIMITER_NAMES)[number];

// `signup` covers registration and asking for another verification link.
// `recovery` covers credential recovery.
// `token` covers using a mailed token: reset-password and verify-email.
// `authoring` covers a mentor's or hiring manager's own executions while writing a
// challenge: verifying a reference solution or a reference query. It is separate
// from `run` so a mentor publishing several challenges in a row never eats into
// the budget students use during a test, and so a test can enforce one without
// the other.
// `pacman` covers the debate round's own model calls. It is service-wide, not
// per student: its job is to stop this feature from eating the account's
// requests-a-minute budget and starving the ranking panel.
// `integrity` covers the paste and focus signals the editor sends. It only bounds
// writes: the editor ignores the answer, so reaching it never affects a student.
// `assistant` covers a student's questions to the AI assistant in the
// AI-assisted round. Each one is a paid call to an outside service, so it has a
// ceiling of its own, separate from the per-round cap on how many questions a
// student may ask at all.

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
