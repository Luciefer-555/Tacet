export function shouldBypassRateLimits(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'test' && env.TACET_TEST_ENFORCE_RATE_LIMITS !== '1';
}
