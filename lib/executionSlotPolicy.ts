/** Pure rules for the shared code-runner slot pool. No database imports. */

import { RUNNER_LIMITS } from './runner/policy';

export const RUNNER_SLOT_POOL = 'runner';
/**
 * A slot is released when the request ends; the lease only bounds a crashed
 * request. It outlasts the longest sandbox, so a slow submission is never
 * treated as abandoned while it is still running.
 */
export const SLOT_LEASE_MS = RUNNER_LIMITS.maxSandboxLifetimeMs + 60_000;

const DEFAULT_MAX_ACTIVE_REQUESTS = 8;
const MAX_ACTIVE_REQUESTS_CEILING = 64;

/**
 * Run/Submit requests allowed to use the code runner at once across all app
 * instances (RUNNER_MAX_ACTIVE_REQUESTS, 1-64, default 8). Each holds one E2B
 * sandbox, so keep it at or below the plan's concurrent-sandbox limit (about 10
 * on the free plan).
 */
export function runnerMaxActiveRequests(env: Record<string, string | undefined>): number {
  const configured = Number(env.RUNNER_MAX_ACTIVE_REQUESTS);
  return Number.isInteger(configured) && configured >= 1 && configured <= MAX_ACTIVE_REQUESTS_CEILING
    ? configured
    : DEFAULT_MAX_ACTIVE_REQUESTS;
}

const DEFAULT_SLOT_WAIT_MS = 30_000;
const MAX_SLOT_WAIT_MS = 120_000;

/** How long a request waits for a free slot before answering busy (RUNNER_SLOT_WAIT_MS, 0-120000, default 30000). */
export function runnerSlotWaitMs(env: Record<string, string | undefined>): number {
  const configured = Number(env.RUNNER_SLOT_WAIT_MS);
  return Number.isInteger(configured) && configured >= 0 && configured <= MAX_SLOT_WAIT_MS ? configured : DEFAULT_SLOT_WAIT_MS;
}

/**
 * Try for a slot until one is free or the wait budget runs out, backing off
 * from 250 ms to 2 s between tries. A burst at a deadline queues here for a
 * few seconds instead of failing. Returns null when the budget is spent.
 */
export async function waitForSlot<T>(
  tryAcquire: () => Promise<T | null>,
  { waitMs, now = Date.now, sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }:
    { waitMs: number; now?: () => number; sleep?: (ms: number) => Promise<void> },
): Promise<T | null> {
  const start = now();
  for (let attempt = 0; ; attempt++) {
    const slot = await tryAcquire();
    if (slot) return slot;
    const delay = Math.min(2_000, 250 * 2 ** attempt);
    if (now() + delay - start > waitMs) return null;
    await sleep(delay);
  }
}

/**
 * Update pipeline that drops expired leases and adds this one only if fewer than
 * `cap` remain, in a single atomic write. The caller checks whether its lease landed.
 */
export function buildAcquireSlotUpdate(leaseId: string, now: Date, expiresAt: Date, cap: number) {
  return [
    {
      $set: {
        leases: {
          $filter: { input: { $ifNull: ['$leases', []] }, cond: { $gt: ['$$this.expiresAt', now] } },
        },
      },
    },
    {
      $set: {
        leases: {
          $cond: [
            { $lt: [{ $size: '$leases' }, cap] },
            { $concatArrays: ['$leases', [{ id: { $literal: leaseId }, expiresAt: expiresAt }]] },
            '$leases',
          ],
        },
      },
    },
  ];
}
