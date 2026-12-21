import { randomUUID } from 'node:crypto';
import ExecutionSlots from '@/models/executionSlots';
import { RunnerError, runnerErrorBody } from '@/lib/runner/index';
import {
  buildAcquireSlotUpdate,
  runnerMaxActiveRequests,
  runnerSlotWaitMs,
  RUNNER_SLOT_POOL,
  SLOT_LEASE_MS,
  waitForSlot,
} from '@/lib/executionSlotPolicy';

export { RUNNER_SLOT_POOL } from '@/lib/executionSlotPolicy';

type Release = () => Promise<void>;

async function tryAcquire(): Promise<Release | null> {
  const leaseId = randomUUID();
  const now = new Date();
  const cap = runnerMaxActiveRequests(process.env);
  const update = buildAcquireSlotUpdate(leaseId, now, new Date(now.getTime() + SLOT_LEASE_MS), cap);
  const pool = await (ExecutionSlots.collection as any).findOneAndUpdate(
    { _id: RUNNER_SLOT_POOL },
    update,
    { upsert: true, returnDocument: 'after' },
  );
  const held = Array.isArray(pool?.leases) && pool.leases.some((lease: { id: string }) => lease.id === leaseId);
  if (!held) return null;
  return async () => {
    await ExecutionSlots.updateOne({ _id: RUNNER_SLOT_POOL }, { $pull: { leases: { id: leaseId } } }).catch(() => {});
  };
}

/**
 * Take one of the shared code-runner slots for this request, waiting up to
 * RUNNER_SLOT_WAIT_MS for one to free. Returns a release function, or null when
 * none freed in time (callers answer 503 EXECUTION_BUSY and the editor retries).
 */
export async function acquireRunnerSlot(): Promise<Release | null> {
  return waitForSlot(tryAcquire, { waitMs: runnerSlotWaitMs(process.env) });
}

export function executionBusyResponse() {
  return runnerErrorResponse(new RunnerError('busy'));
}

/** The HTTP answer for any runner failure. Nothing was graded, so a retry is safe. */
export function runnerErrorResponse(error: RunnerError) {
  const { status, body, retryAfter } = runnerErrorBody(error);
  return Response.json(body, { status, headers: retryAfter ? { 'Retry-After': retryAfter } : undefined });
}
