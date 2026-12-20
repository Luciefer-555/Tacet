import { RunnerError } from './policy';

export interface SandboxGateOptions {
  /** Sandboxes alive at once in this process. */
  maxConcurrent: number;
  /** Requests allowed to wait for a sandbox; one more is answered busy at once. */
  maxWaiting: number;
  /** Minimum spacing between sandbox creations, for E2B's creation rate limit. */
  minIntervalMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface SandboxGate {
  /** Run `work` once a sandbox may be created. Throws RunnerError('busy') when the queue is full. */
  run<T>(work: () => Promise<T>): Promise<T>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A small bounded queue in front of sandbox creation. It caps concurrent
 * sandboxes, spaces creations out (the free plan allows about one a second),
 * and holds a burst — a cohort pressing Submit at the deadline — in order
 * instead of failing it. Beyond `maxWaiting` it answers busy straight away,
 * so memory and latency stay bounded.
 */
export function createSandboxGate({
  maxConcurrent,
  maxWaiting,
  minIntervalMs,
  now = Date.now,
  sleep = defaultSleep,
}: SandboxGateOptions): SandboxGate {
  let active = 0;
  let nextStartAt = -Infinity;
  const waiting: Array<() => void> = [];

  async function acquire(): Promise<void> {
    if (active < maxConcurrent && waiting.length === 0) {
      active += 1;
      return;
    }
    if (waiting.length >= maxWaiting) throw new RunnerError('busy');
    // The releaser hands its place over directly, so `active` does not change here.
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function release(): void {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }

  async function pace(): Promise<void> {
    // Reserve the start time synchronously, so concurrent callers queue behind each other.
    const current = now();
    const startAt = Math.max(current, nextStartAt);
    nextStartAt = startAt + minIntervalMs;
    const wait = startAt - current;
    if (wait > 0) await sleep(wait);
  }

  return {
    async run<T>(work: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        await pace();
        return await work();
      } finally {
        release();
      }
    },
  };
}
