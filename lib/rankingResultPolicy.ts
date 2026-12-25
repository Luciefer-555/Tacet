import { Types } from 'mongoose';

export interface TrustedRankingResult {
  submissionId: string;
  finalScore: number;
  rationale: string;
  flags: unknown[];
  /** The prompt-injection finding's reason, or null (D-63). */
  injection: string | null;
}

/** The service's injection reason, as text of bounded length, or null. */
function trustedInjection(result: Record<string, unknown>): string | null {
  return typeof result.injection === 'string' && result.injection.trim()
    ? result.injection.slice(0, 300)
    : null;
}

/** The writes that record, or clear, a submission's prompt-injection flag. */
function injectionFields(injection: string | null | undefined) {
  // Only a non-empty reason flags: a result without the field is unflagged.
  const flagged = typeof injection === 'string' && injection.length > 0;
  return { aiInjectionFlagged: flagged, aiInjectionReason: flagged ? injection : null };
}

/** Keep only model results for submissions sent in this problem's ranking batch. */
export function filterRankingResults(results: unknown, eligibleIds: Iterable<string>): TrustedRankingResult[] {
  const allowed = new Set(eligibleIds);
  if (!Array.isArray(results)) return [];
  return results
    .filter((result): result is Record<string, unknown> => Boolean(result) && typeof result === 'object')
    // A judge failure is never a score, whatever number came with it.
    .filter((result) => result.status !== JUDGE_FAILED)
    .filter((result) => allowed.has(String(result.submissionId)) &&
      typeof result.finalScore === 'number' && Number.isFinite(result.finalScore) &&
      result.finalScore >= 0 && result.finalScore <= 100)
    .map((result) => ({
      submissionId: String(result.submissionId),
      finalScore: result.finalScore as number,
      rationale: typeof result.rationale === 'string' ? result.rationale.slice(0, 4000) : '',
      flags: Array.isArray(result.flags)
        ? result.flags.filter((flag): flag is string => typeof flag === 'string').slice(0, 20).map((flag) => flag.slice(0, 160))
        : [],
      injection: trustedInjection(result),
    }))
    .sort((a, b) => b.finalScore - a.finalScore);
}

/**
 * The ids the ranking service did not start before its job's start cutoff, kept
 * only when they were in the batch that was sent.
 */
export function filterDeferredIds(deferred: unknown, eligibleIds: Iterable<string>): string[] {
  const allowed = new Set(eligibleIds);
  if (!Array.isArray(deferred)) return [];
  return [...new Set(deferred.filter((id): id is string => typeof id === 'string' && allowed.has(id)))];
}

/** The ranking service's answer when its judge gave no usable score after its bounded retries. */
export const JUDGE_FAILED = 'judge_failed';

export interface JudgeFailure {
  submissionId: string;
  rationale: string;
  flags: string[];
  injection: string | null;
}

/** Judge failures for submissions sent in this problem's ranking batch, and no others. */
export function filterJudgeFailures(results: unknown, eligibleIds: Iterable<string>): JudgeFailure[] {
  const allowed = new Set(eligibleIds);
  if (!Array.isArray(results)) return [];
  return results
    .filter((result): result is Record<string, unknown> => Boolean(result) && typeof result === 'object')
    .filter((result) => result.status === JUDGE_FAILED && allowed.has(String(result.submissionId)))
    .map((result) => ({
      submissionId: String(result.submissionId),
      rationale: typeof result.rationale === 'string'
        ? result.rationale.slice(0, 4000)
        : 'The AI judge could not score this submission. Retry ranking for this submission.',
      flags: Array.isArray(result.flags)
        ? result.flags.filter((flag): flag is string => typeof flag === 'string').slice(0, 20).map((flag) => flag.slice(0, 160))
        : [],
      injection: trustedInjection(result),
    }));
}

/**
 * One guarded update per judge-failed submission: no score, the reason, and
 * the flags (a prompt-injection flag survives a judge failure). The same guard
 * as a rank write, so a scored submission or a better resubmit is untouched.
 * The queue status is written by rankingStatusWritesForJobEnd.
 */
export function buildJudgeFailedWrites(problemId: string, failures: JudgeFailure[], snapshot: RankSnapshotEntry[]) {
  const sentAt = new Map(snapshot.map((entry) => [String(entry.submissionId), new Date(entry.submittedAt)]));
  return failures
    .filter((failure) => sentAt.has(failure.submissionId))
    .map((failure) => ({
      updateOne: {
        filter: {
          _id: new Types.ObjectId(failure.submissionId),
          problemId: new Types.ObjectId(problemId),
          status: { $ne: 'scored' },
          submittedAt: sentAt.get(failure.submissionId),
        },
        update: {
          $set: {
            aiScore: null,
            aiRationale: failure.rationale,
            aiFlags: failure.flags,
            ...injectionFields(failure.injection),
          },
        },
      },
    }));
}

/** Coding: best attempt passes at least one test and is unscored (or stale). Open-ended: unscored. */
export function rankingEligibility(isCoding: boolean) {
  return isCoding
    ? { $or: [{ correctnessScore: { $gt: 0 } }, { stagesCompleted: { $gt: 0 } }], status: { $in: ['submitted', 'failed_gate'] } }
    : { status: 'submitted' };
}

/**
 * Whether ranking has nothing left to do for a coding submission: it was
 * scored, given up on, or is not one that ranking takes (rankingEligibility).
 * A better resubmission goes back to "submitted" and waits again.
 */
export function rankingFinished(submission: { status?: string | null; rankingStatus?: string | null; correctnessScore?: number | null; stagesCompleted?: number | null }): boolean {
  if (submission.rankingStatus === 'failed' || submission.rankingStatus === 'ai_unavailable') return true;
  const eligible = (submission.correctnessScore ?? 0) > 0 || (submission.stagesCompleted ?? 0) > 0;
  return !eligible || (submission.status !== 'submitted' && submission.status !== 'failed_gate');
}

export type RankSnapshotEntry = { submissionId: string | Types.ObjectId; submittedAt: Date | string };

/**
 * One guarded update per ranked submission. A result applies only if the
 * submission still holds the best attempt that was sent for ranking and is not
 * already scored, so a better resubmit during ranking keeps its unscored state.
 */
export function buildRankWrites(problemId: string, results: TrustedRankingResult[], snapshot: RankSnapshotEntry[]) {
  const sentAt = new Map(snapshot.map((entry) => [String(entry.submissionId), new Date(entry.submittedAt)]));
  return results
    .filter((result) => sentAt.has(result.submissionId))
    .map((result) => ({
      updateOne: {
        filter: {
          _id: new Types.ObjectId(result.submissionId),
          problemId: new Types.ObjectId(problemId),
          status: { $ne: 'scored' },
          submittedAt: sentAt.get(result.submissionId),
        },
        update: {
          $set: {
            aiScore: result.finalScore,
            aiRationale: result.rationale,
            aiFlags: result.flags,
            ...injectionFields(result.injection),
            rankStale: false,
            status: 'scored',
          },
        },
      },
    }));
}

export function publicRankJob(job: {
  _id: unknown; status: string; rankedCount?: number | null; error?: string | null;
  createdAt?: Date | string; finishedAt?: Date | string | null; snapshot?: unknown[];
}) {
  return {
    jobId: String(job._id),
    status: job.status,
    submissionCount: job.snapshot?.length ?? 0,
    rankedCount: job.rankedCount ?? 0,
    error: job.error ?? null,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt ?? null,
  };
}

/**
 * Whether the ranking service should judge security, under
 * RANKING_SCORE_MODE=rubric: only on a problem carrying the "security" skill tag.
 */
export function rankingProblemSecurityTagged(skillTags: unknown): boolean {
  return Array.isArray(skillTags) && skillTags.includes('security');
}
