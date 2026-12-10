/**
 * Load-test arithmetic for the ranking queue (Phase A step 6).
 *
 * Two questions a load test has to answer, and both are easy to get wrong by
 * accident: how long a batch should take once the model's calls-per-minute
 * limit is applied, and whether every submission is still accounted for at the
 * end. The second is the one that matters — a queue that silently drops a
 * submission looks exactly like a fast queue.
 *
 * Pure: no database, no network, no clock of its own.
 */

/** Statuses a submission can be in, from `lib/rankingQueue.ts`. */
export interface QueueCounts {
  unranked?: number;
  queued?: number;
  ranking?: number;
  ranked?: number;
  failed?: number;
}

export interface PaceSchedule {
  calls: number;
  perMinute: number;
  /** How many full-rate bursts the calls are spread over. */
  waves: number;
  /** The waiting the limit forces, excluding the time the calls themselves take. */
  estimatedSeconds: number;
}

/**
 * How a batch of model calls is paced by a calls-per-minute limit. The limit
 * delays calls; it never refuses them, which is why a load test measures a
 * drain time rather than a rejection count.
 */
export function paceSchedule({ calls, perMinute }: { calls: number; perMinute: number }): PaceSchedule {
  if (!Number.isFinite(perMinute) || perMinute <= 0) {
    throw new Error('paceSchedule needs a positive calls per minute');
  }
  const total = Math.max(0, Math.floor(calls));
  const waves = Math.ceil(total / perMinute);
  return {
    calls: total,
    perMinute,
    waves,
    estimatedSeconds: Math.max(0, waves - 1) * 60,
  };
}

export interface QueueAccounting {
  expected: number;
  accountedFor: number;
  /** Submissions in no state at all. Anything above zero is a lost submission. */
  lost: number;
  /** Rows beyond the expected count — a double-insert or a miscounted batch. */
  unexpected: number;
  /** Every submission resolved: ranked or given up on, none still waiting. */
  complete: boolean;
  counts: Required<QueueCounts>;
}

function normalize(counts: QueueCounts): Required<QueueCounts> {
  const at = (value: number | undefined) => (typeof value === 'number' && value > 0 ? Math.floor(value) : 0);
  return {
    unranked: at(counts?.unranked),
    queued: at(counts?.queued),
    ranking: at(counts?.ranking),
    ranked: at(counts?.ranked),
    failed: at(counts?.failed),
  };
}

/**
 * Whether every submission is still somewhere. `lost` is the number that are
 * in no state at all, which is the failure a load test exists to catch.
 */
export function queueAccounting(counts: QueueCounts, expected: number): QueueAccounting {
  const normalized = normalize(counts);
  const accountedFor = Object.values(normalized).reduce((sum, value) => sum + value, 0);
  const pending = normalized.unranked + normalized.queued + normalized.ranking;

  return {
    expected,
    accountedFor,
    lost: Math.max(0, expected - accountedFor),
    unexpected: Math.max(0, accountedFor - expected),
    complete: accountedFor === expected && pending === 0,
    counts: normalized,
  };
}

export interface DrainReportInput {
  submissions: number;
  counts: QueueCounts;
  startedAt: number;
  finishedAt: number;
  modelCalls: number;
  perMinute: number;
}

export interface DrainReport extends QueueAccounting {
  submissions: number;
  drainedSeconds: number;
  modelCalls: number;
  pacedWaves: number;
  /** The fastest the rate limit permits. A drain below this was not rate-limited. */
  pacingFloorSeconds: number;
}

export function drainReport(input: DrainReportInput): DrainReport {
  const accounting = queueAccounting(input.counts, input.submissions);
  const schedule = paceSchedule({ calls: input.modelCalls, perMinute: input.perMinute });

  return {
    ...accounting,
    submissions: input.submissions,
    drainedSeconds: Math.round((input.finishedAt - input.startedAt) / 1000),
    modelCalls: schedule.calls,
    pacedWaves: schedule.waves,
    pacingFloorSeconds: schedule.estimatedSeconds,
  };
}
