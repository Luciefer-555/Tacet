/**
 * What the pilot counts about debate rounds.
 *
 * Counts only. No candidate, no transcript, no scenario — the same rule the
 * deletion counter follows, for the same reason: an instrumentation collection
 * that holds a person's work is a second copy of it that no deletion path was
 * written for.
 */

export interface PacmanSessionRow {
  readonly status: string;
  readonly endedReason: string | null;
  readonly injectionAttempts: number;
  /** Whether the Judge has scored it. A boolean, never the score itself. */
  readonly judged?: boolean;
  /** How many ghost replies in this round needed a second attempt. */
  readonly ghostReplyRetries?: number;
  /** How many fell back to a fixed line because both attempts were empty. */
  readonly ghostReplyFallbacks?: number;
}

export interface PacmanCounts {
  readonly total: number;
  readonly active: number;
  readonly completed: number;
  /** Ended because a turn, time or budget cap was reached, not because it finished. */
  readonly endedOnCap: number;
  /** How many rounds the Judge has scored. A count, never a band or an axis. */
  readonly judged: number;
  readonly injectionAttempts: number;
  /**
   * Ghost replies that needed a second attempt, and those that ended in a fixed
   * line. Counts only, like everything else here: whether the pilot is leaning
   * on the fallback is worth watching, and the line itself is not.
   */
  readonly ghostReplyRetries: number;
  readonly ghostReplyFallbacks: number;
}

const CAP_REASONS = new Set(['turn_cap', 'time_cap', 'budget_cap']);

export function pacmanCounts(rows: readonly PacmanSessionRow[]): PacmanCounts {
  let active = 0;
  let completed = 0;
  let endedOnCap = 0;
  let judged = 0;
  let injectionAttempts = 0;
  let ghostReplyRetries = 0;
  let ghostReplyFallbacks = 0;

  for (const row of rows) {
    if (row.status === 'active') active += 1;
    if (row.endedReason === 'complete') completed += 1;
    else if (row.endedReason && CAP_REASONS.has(row.endedReason)) endedOnCap += 1;
    if (row.judged === true) judged += 1;
    injectionAttempts += Number.isFinite(row.injectionAttempts) ? row.injectionAttempts : 0;
    // Absent on every round recorded before these counters existed, which is
    // zero of them rather than a gap.
    ghostReplyRetries += Number.isFinite(row.ghostReplyRetries) ? (row.ghostReplyRetries as number) : 0;
    ghostReplyFallbacks += Number.isFinite(row.ghostReplyFallbacks) ? (row.ghostReplyFallbacks as number) : 0;
  }

  return { total: rows.length, active, completed, endedOnCap, judged, injectionAttempts, ghostReplyRetries, ghostReplyFallbacks };
}
