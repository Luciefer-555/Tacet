import { z } from 'zod';

/** Submit stays accepted this long after closesAt (and a timed deadline), for network slack. */
export const SUBMIT_GRACE_MS = 60_000;

export type ScheduleState = 'not_open' | 'open' | 'closed';
type Scheduled = { opensAt?: Date | string | null; closesAt?: Date | string | null };

const time = (value: Date | string | null | undefined) => (value ? new Date(value).getTime() : null);

/** Where a challenge is in its window. graceMs extends the close time. */
export function scheduleState(problem: Scheduled, nowMs = Date.now(), graceMs = 0): ScheduleState {
  const opensAt = time(problem.opensAt);
  const closesAt = time(problem.closesAt);
  if (opensAt !== null && nowMs < opensAt) return 'not_open';
  if (closesAt !== null && nowMs > closesAt + graceMs) return 'closed';
  return 'open';
}

export type ChallengeState = ScheduleState | 'draft';

/** What a dashboard shows: the window above, unless the owner closed the challenge or never published it. */
export function challengeState(problem: Scheduled & { status?: string | null }, nowMs = Date.now()): ChallengeState {
  if (problem.status === 'draft' || problem.status === 'closed') return problem.status;
  return scheduleState(problem, nowMs);
}

/** 403 body when Run/Submit fall outside the window, else null. Run gets no grace. */
export function scheduleRefusal(problem: Scheduled, action: 'run' | 'submit', nowMs = Date.now()) {
  const state = scheduleState(problem, nowMs, action === 'submit' ? SUBMIT_GRACE_MS : 0);
  if (state === 'not_open') {
    return { status: 403, body: { success: false, code: 'NOT_OPEN_YET', error: 'This challenge has not opened yet.', opensAt: problem.opensAt ?? null } };
  }
  if (state === 'closed') {
    return { status: 403, body: { success: false, code: 'CHALLENGE_CLOSED', error: 'This challenge has closed and no longer accepts runs or submissions.', closesAt: problem.closesAt ?? null } };
  }
  return null;
}

/** A timed session ends at its time limit or at the challenge's closesAt, whichever is first. */
export function sessionDeadlineMs(startedAt: Date | string, timeLimitMinutes: number, closesAt?: Date | string | null): number {
  const byLimit = new Date(startedAt).getTime() + timeLimitMinutes * 60 * 1000;
  const close = time(closesAt);
  return close === null ? byLimit : Math.min(byLimit, close);
}

/** A moment as a datetime-local field shows it: the viewer's own time, to the minute. */
export function toLocalInput(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** opensAt/closesAt as sent by the mentor form (ISO strings or null to clear). */
export const scheduleFieldsSchema = z.object({
  opensAt: z.string().datetime().nullable().optional(),
  closesAt: z.string().datetime().nullable().optional(),
});

export const SCHEDULE_ORDER_ERROR = 'The closing time must be after the opening time.';

/** True when both times are set and the challenge would close before (or as) it opens. */
export function scheduleOutOfOrder(opensAt?: Date | string | null, closesAt?: Date | string | null): boolean {
  const opens = time(opensAt);
  const closes = time(closesAt);
  return opens !== null && closes !== null && closes <= opens;
}
