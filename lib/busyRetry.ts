/**
 * The editor's answer to a busy code runner. EXECUTION_BUSY means the request
 * was refused before anything ran or was recorded (no attempt used), so it is
 * always safe to send again. At a deadline many students submit at once; a
 * short, bounded retry turns that burst into a queue instead of a failure.
 *
 * Only EXECUTION_BUSY is retried. Every other answer, including a runner
 * outage, goes straight back to the caller to show its own message.
 */

export const BUSY_RETRY_LIMITS = Object.freeze({
  /** Used when the server sends no usable Retry-After. */
  defaultWaitMs: 3000,
  /** No single wait is longer than this, whatever the server asks. */
  maxWaitMs: 10_000,
  /**
   * The student is never left waiting longer than this in total, counted in
   * wall time: each request may itself wait on the server for a slot.
   */
  maxTotalWaitMs: 60_000,
});

export interface BusyRetryOptions {
  /** Called before each wait so the editor can show "busy, retrying". */
  onRetry?: (attempt: number, waitMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function isRunnerBusy(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  const body = await response.clone().json().catch(() => null) as { code?: unknown } | null;
  return body?.code === 'EXECUTION_BUSY';
}

function waitFor(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  if (!Number.isFinite(seconds) || seconds <= 0) return BUSY_RETRY_LIMITS.defaultWaitMs;
  return Math.min(seconds * 1000, BUSY_RETRY_LIMITS.maxWaitMs);
}

export async function fetchWithBusyRetry(
  send: () => Promise<Response>,
  { onRetry, sleep = defaultSleep, now = Date.now }: BusyRetryOptions = {},
): Promise<Response> {
  const startedAt = now();
  for (let attempt = 1; ; attempt += 1) {
    const response = await send();
    if (!await isRunnerBusy(response)) return response;
    const remainingMs = BUSY_RETRY_LIMITS.maxTotalWaitMs - (now() - startedAt);
    const waitMs = Math.min(waitFor(response), remainingMs);
    if (waitMs <= 0) return response;
    onRetry?.(attempt, waitMs);
    await sleep(waitMs);
  }
}
