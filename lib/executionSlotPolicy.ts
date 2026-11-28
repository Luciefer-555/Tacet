/** Pure rules for the shared Judge0 slot pool. No database imports. */

export const JUDGE0_SLOT_POOL = 'judge0';
/** A slot is released when the request ends; the lease only bounds a crashed request. */
export const SLOT_LEASE_MS = 60_000;

const DEFAULT_MAX_ACTIVE_REQUESTS = 8;
const MAX_ACTIVE_REQUESTS_CEILING = 64;

/**
 * Run/Submit requests allowed to talk to Judge0 at once across all app instances
 * (JUDGE0_MAX_ACTIVE_REQUESTS, 1-64, default 8). Each request sends at most
 * JUDGE0_MAX_CONCURRENCY test cases at a time, so Judge0 sees at most the product.
 */
export function judge0MaxActiveRequests(env: Record<string, string | undefined>): number {
  const configured = Number(env.JUDGE0_MAX_ACTIVE_REQUESTS);
  return Number.isInteger(configured) && configured >= 1 && configured <= MAX_ACTIVE_REQUESTS_CEILING
    ? configured
    : DEFAULT_MAX_ACTIVE_REQUESTS;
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
