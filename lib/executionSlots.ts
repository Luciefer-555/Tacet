import { randomUUID } from 'node:crypto';
import ExecutionSlots from '@/models/executionSlots';
import { buildAcquireSlotUpdate, judge0MaxActiveRequests, JUDGE0_SLOT_POOL, SLOT_LEASE_MS } from '@/lib/executionSlotPolicy';

export { JUDGE0_SLOT_POOL } from '@/lib/executionSlotPolicy';

/**
 * Take one of the shared Judge0 slots for this request. Returns a release
 * function, or null when every slot is in use (callers answer 503).
 */
export async function acquireJudge0Slot(): Promise<(() => Promise<void>) | null> {
  const leaseId = randomUUID();
  const now = new Date();
  const cap = judge0MaxActiveRequests(process.env);
  const update = buildAcquireSlotUpdate(leaseId, now, new Date(now.getTime() + SLOT_LEASE_MS), cap);
  const pool = await (ExecutionSlots.collection as any).findOneAndUpdate(
    { _id: JUDGE0_SLOT_POOL },
    update,
    { upsert: true, returnDocument: 'after' },
  );
  const held = Array.isArray(pool?.leases) && pool.leases.some((lease: { id: string }) => lease.id === leaseId);
  if (!held) return null;
  return async () => {
    await ExecutionSlots.updateOne({ _id: JUDGE0_SLOT_POOL }, { $pull: { leases: { id: leaseId } } }).catch(() => {});
  };
}

export function executionBusyResponse() {
  return Response.json(
    { success: false, code: 'EXECUTION_BUSY', error: 'The code runner is busy. Try again in a few seconds.' },
    { status: 503, headers: { 'Retry-After': '5' } },
  );
}
