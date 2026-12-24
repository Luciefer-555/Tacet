/**
 * The ranking queue.
 *
 * Grading and ranking are different problems and now have different paths.
 * Grading runs in the code runner and is fast and cheap, so it stays synchronous: a
 * student presses Submit and gets their pass rate. AI ranking is slow, costs
 * money and is rate-limited by the model provider, so it is a queue with a
 * status per submission, which the student and the reviewer can both see.
 *
 * The rule the whole design turns on: **a submission is never lost**. A
 * ranking that fails, times out or is rate-limited goes back to `queued` with a
 * longer wait, and only stops being retried after `MAX_RANKING_ATTEMPTS` — at
 * which point it says `failed` rather than pretending to be ranked or sitting
 * in the queue for ever.
 *
 * Pure: no database, no network. The writes are returned as bulkWrite
 * operations so the caller applies them in one guarded round trip.
 */

/**
 * `judge_failed`: the ranking service's AI judge gave no usable score after its
 * own bounded retries. It holds no score, waits out a back-off for the sweep's
 * next attempt, and blocks the release of results meanwhile (D-65).
 *
 * `ai_unavailable`: the judge failed on MAX_JUDGE_ATTEMPTS attempts. It holds
 * no score and keeps its test tier; the sweep stops trying, a person can still
 * retry it, and the owner may release results past it once they confirm the
 * list (D-65).
 */
export const RANKING_STATUSES = ['unranked', 'queued', 'ranking', 'ranked', 'failed', 'judge_failed', 'ai_unavailable'] as const;
export type RankingStatus = (typeof RANKING_STATUSES)[number];

/** Seconds to wait before each retry. Grows, then stops growing. */
export const RANKING_BACKOFF_SECONDS = [30, 120, 600, 1800] as const;
export const MAX_RANKING_ATTEMPTS = 5;
/** Judge failures, automatic attempts included, before a submission is AI review unavailable. */
export const MAX_JUDGE_ATTEMPTS = 3;

/** A status that means the reviewer and the student should be told to wait. */
export function isRankingInProgress(status: string | undefined | null): boolean {
  return status === 'queued' || status === 'ranking';
}

/**
 * What to say about this submission's ranking, or null when there is nothing to
 * say. The same sentence goes to the student and to the reviewer: a reviewer
 * seeing "ranked" while a student sees "in progress" would be worse than either.
 */
export function rankingProgressLabel(status: string | undefined | null): string | null {
  if (status === 'queued') return 'Ranking in progress — waiting in the queue.';
  if (status === 'ranking') return 'Ranking in progress.';
  if (status === 'failed') return 'Ranking could not be completed. A reviewer can try again.';
  if (status === 'judge_failed') return 'The AI judge could not score this submission yet. Ranking will try again shortly.';
  if (status === 'ai_unavailable') return 'AI review unavailable for this submission. Its test result stands; a reviewer can retry the AI review.';
  // Student only: ranking is done and held as a draft until the owner releases it (D-53).
  if (status === 'awaiting_release') return 'Ranked. Results appear here once your mentor releases them.';
  return null;
}

/** When the next attempt may run, given how many have already been made. */
export function nextRankingRetryAt(attempts: number, now: Date = new Date()): Date {
  const index = Math.min(Math.max(0, attempts), RANKING_BACKOFF_SECONDS.length - 1);
  return new Date(now.getTime() + RANKING_BACKOFF_SECONDS[index] * 1000);
}

export interface RankingStatusFields {
  rankingStatus: RankingStatus;
  rankingAttempts: number;
  rankingRetryAt: Date | null;
}

/**
 * Where a submission goes after a ranking attempt failed. Back in the queue
 * with a longer wait, until the attempts run out.
 */
export function rankingStatusAfterFailure(attempts: number, now: Date = new Date()): RankingStatusFields {
  const used = attempts + 1;
  if (attempts >= MAX_RANKING_ATTEMPTS) {
    return { rankingStatus: 'failed', rankingAttempts: attempts, rankingRetryAt: null };
  }
  return { rankingStatus: 'queued', rankingAttempts: used, rankingRetryAt: nextRankingRetryAt(attempts, now) };
}

/**
 * Where a submission goes after the judge failed on it (D-65): back for an
 * automatic attempt after a back-off, until MAX_JUDGE_ATTEMPTS have failed,
 * then AI review unavailable with nothing scheduled. No queue attempt is
 * spent: the service answered, so this was not an outage.
 */
export function statusAfterJudgeFailure(judgeAttempts: number, now: Date = new Date()) {
  const used = judgeAttempts + 1;
  if (used >= MAX_JUDGE_ATTEMPTS) {
    return { rankingStatus: 'ai_unavailable' as const, judgeAttempts: used, rankingRetryAt: null };
  }
  return { rankingStatus: 'judge_failed' as const, judgeAttempts: used, rankingRetryAt: nextRankingRetryAt(judgeAttempts, now) };
}

interface QueueRow {
  rankingStatus?: string | null;
  rankingRetryAt?: Date | string | null;
}

/**
 * The submissions a ranking run should pick up.
 *
 * An automatic drain takes the never-ranked and the queued whose wait has
 * passed; a submission already `ranking` belongs to a live job, and `ranked`
 * and given-up `failed` ones are finished.
 *
 * A reviewer pressing "Rank submissions" is not a hot loop, so `manual` ignores
 * the backoff and takes the given-up ones too: a human asking again is the
 * whole point of the button, and making them wait out a backoff they cannot
 * see would read as the button being broken.
 */
export function submissionsDueForRanking<T extends QueueRow>(
  rows: T[],
  now: Date = new Date(),
  { manual = false }: { manual?: boolean } = {}
): T[] {
  return rows.filter((row) => {
    const status = row.rankingStatus ?? 'unranked';
    if (status === 'unranked') return true;
    if (status === 'ranking' || status === 'ranked') return false;
    // Given up on, or AI review unavailable: only a person pressing the button
    // retries it, so an automatic drain cannot loop on it. A judge failure
    // short of MAX_JUDGE_ATTEMPTS waits out its back-off like a queued one.
    if (status === 'failed' || status === 'ai_unavailable') return manual;
    if (manual || !row.rankingRetryAt) return true;
    return new Date(row.rankingRetryAt).getTime() <= now.getTime();
  });
}

type BulkWrite = {
  updateOne: {
    filter: Record<string, unknown>;
    update: { $set: Record<string, unknown> };
  };
};

/**
 * Mark a job's submissions as being ranked right now. Guarded on the status, so
 * a write arriving late cannot drag a submission that has since been ranked
 * back into the queue.
 */
export function rankingStatusWritesForJobStart(submissionIds: unknown[], _now: Date = new Date()): BulkWrite[] {
  return submissionIds.map((id) => ({
    updateOne: {
      filter: { _id: id, rankingStatus: { $in: ['queued', 'unranked', 'failed', 'judge_failed', 'ai_unavailable', null] } },
      update: { $set: { rankingStatus: 'ranking', rankingRetryAt: null } },
    },
  }));
}

/**
 * Close a job out: the submissions that came back with a result are ranked, and
 * every other one the job was given goes back in the queue. A job that failed
 * outright passes an empty `rankedIds`, so everything it held is requeued.
 *
 * `deferredIds` are the ones the service never started because the job reached
 * its start cutoff (ranking-service/main.py RANK_JOB_START_CUTOFF_SECONDS).
 * Nothing went wrong with them, so they are queued for the next chunk at once,
 * with no back-off and no attempt used.
 */
export function rankingStatusWritesForJobEnd(
  submissionIds: unknown[],
  rankedIds: unknown[],
  now: Date = new Date(),
  attemptsById: Record<string, number> = {},
  judgeFailedIds: unknown[] = [],
  sentAtById: Record<string, Date> = {},
  deferredIds: unknown[] = [],
  judgeAttemptsById: Record<string, number> = {}
): BulkWrite[] {
  const ranked = new Set(rankedIds.map((id) => String(id)));
  const judgeFailed = new Set(judgeFailedIds.map((id) => String(id)));
  const deferred = new Set(deferredIds.map((id) => String(id)));
  // A verdict belongs to the attempt that was sent. An attempt submitted while
  // the job ran has a newer submittedAt and keeps its own status.
  const sentAttempt = (id: unknown, key: string) => (
    sentAtById[key] ? { _id: id, submittedAt: sentAtById[key] } : { _id: id }
  );

  return submissionIds.map((id) => {
    const key = String(id);
    if (ranked.has(key)) {
      return {
        updateOne: {
          filter: sentAttempt(id, key),
          update: { $set: { rankingStatus: 'ranked', rankingRetryAt: null } },
        },
      };
    }
    if (judgeFailed.has(key)) {
      // Guarded on 'ranking' as well: a poll repeated after a crash must not
      // count the same failure twice.
      return {
        updateOne: {
          filter: { ...sentAttempt(id, key), rankingStatus: 'ranking' },
          update: { $set: statusAfterJudgeFailure(judgeAttemptsById[key] ?? 0, now) },
        },
      };
    }
    if (deferred.has(key)) {
      return {
        updateOne: {
          filter: sentAttempt(id, key),
          update: { $set: { rankingStatus: 'queued', rankingRetryAt: null } },
        },
      };
    }
    const fields = rankingStatusAfterFailure(attemptsById[key] ?? 0, now);
    return { updateOne: { filter: { _id: id }, update: { $set: { ...fields } } } };
  });
}
