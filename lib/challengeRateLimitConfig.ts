/**
 * Share-code lookup limits (CHALLENGE_RATE_LIMIT_*). The per-user limit stops code
 * guessing; the per-IP ceiling is high because a whole lab shares one college NAT.
 */
export function challengeRateLimitConfig(env: Record<string, string | undefined>) {
  return {
    windowMs: positive(env.CHALLENGE_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    userMax: positive(env.CHALLENGE_RATE_LIMIT_USER_MAX, 30),
    ipMax: positive(env.CHALLENGE_RATE_LIMIT_IP_MAX, 600),
  };
}

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}
