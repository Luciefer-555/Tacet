/**
 * What a student is told when the system is busy (Phase A step 6).
 *
 * A rate limit and a full queue are not failures: the work is safe and the only
 * useful instruction is to wait. So they get their own kind, `wait`, and their
 * own sentences, and the sentences live here rather than coming back from the
 * server — a response body can carry a stack trace, a hostname or a line
 * number, and none of that belongs in front of a student.
 *
 * Anything that is not a wait returns null, so the caller's normal error
 * handling still runs.
 */

export interface RetryGuidance {
  kind: 'wait';
  message: string;
}

export const RETRY_GUIDANCE: Record<string, RetryGuidance> = Object.freeze({
  tooManyRequests: {
    kind: 'wait',
    message: 'That was a lot at once. Give it a moment and try again.',
  },
  runnerBusy: {
    kind: 'wait',
    message: 'The code runner is working through a queue. Try again in a few seconds.',
  },
  runnerUnavailable: {
    kind: 'wait',
    message: 'The code runner is unavailable right now. Your code was not run and no attempt was used. Try again in a minute.',
  },
  rankingQueueFull: {
    kind: 'wait',
    message: 'Your work is saved and waiting its turn to be reviewed. Check back in a moment.',
  },
  serviceBusy: {
    kind: 'wait',
    message: 'Things are busy right now. Give it a moment and try again.',
  },
});

export interface RetryGuidanceInput {
  status?: number;
  code?: string | null;
  /** The server's own text. Read for routing only; never shown. */
  error?: string | null;
}

export function retryGuidance(input: RetryGuidanceInput): RetryGuidance | null {
  const { status, code } = input ?? {};

  if (code === 'EXECUTION_BUSY') return RETRY_GUIDANCE.runnerBusy;
  if (code === 'RUNNER_UNAVAILABLE') return RETRY_GUIDANCE.runnerUnavailable;
  if (code === 'RANKING_QUEUE_FULL') return RETRY_GUIDANCE.rankingQueueFull;

  if (status === 429) return RETRY_GUIDANCE.tooManyRequests;
  // A 503 means the thing behind this request is at capacity, whatever it is.
  if (status === 503) return RETRY_GUIDANCE.serviceBusy;

  return null;
}
