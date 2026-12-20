import { RunnerError, sandboxTimeoutMs, type RunnerErrorKind, type Runner, type RunResult, type RunTestsRequest } from './policy';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const ERROR_KINDS: RunnerErrorKind[] = ['busy', 'rate_limited', 'unavailable', 'unauthorized', 'misconfigured', 'unsupported_language', 'input_too_large'];

/**
 * The test seam: a loopback endpoint that answers runTests requests in place
 * of E2B, so the API and e2e suites can drive the real routes offline. It is
 * honoured only on a loopback host, and only over HTTPS when NODE_ENV is
 * production, so no configuration can point student code at a remote server
 * through it.
 */
export function testRunnerUrl(env: Record<string, string | undefined>): string | null {
  const raw = env.TACET_TEST_RUNNER_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) return null;
  if (env.NODE_ENV === 'production' ? url.protocol !== 'https:' : url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return raw;
}

/** A runner that forwards each runTests call to the test seam, with the same contract as E2B. */
export function createHttpRunner(url: string): Runner {
  return {
    async runTests(request: RunTestsRequest): Promise<RunResult[]> {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(sandboxTimeoutMs(request.programs.length)),
        });
      } catch {
        throw new RunnerError('unavailable');
      }
      const body = await response.json().catch(() => null) as { results?: RunResult[]; error?: string } | null;
      if (!response.ok || !Array.isArray(body?.results)) {
        const kind = ERROR_KINDS.find((candidate) => candidate === body?.error) ?? 'unavailable';
        throw new RunnerError(kind);
      }
      return body.results;
    },
  };
}
