/**
 * Ranked results are a draft until the challenge owner releases them (D-53).
 *
 * Ranking writes AI scores into submissions as soon as the ranking service
 * answers. Until the owner clicks Release, a student sees their own test
 * results (those come from running their code at Submit) and that ranking is
 * done, and nothing that ranking produced: no AI score, no band, no "scored".
 */

export interface ReleasableProblem {
  resultsReleasedAt?: unknown;
}

/** Released only when a real date is recorded. A missing or broken field is a draft. */
export function isResultsReleased(problem: ReleasableProblem | null | undefined): boolean {
  const value = problem?.resultsReleasedAt;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (typeof value === 'string') return value.length > 0 && !Number.isNaN(new Date(value).getTime());
  return false;
}

interface RankedFields {
  status?: string;
  aiScore?: number | null;
  rankingStatus?: string;
  correctnessGatePassed?: boolean | null;
}

/** What the student is told while ranking is finished but not released. */
export const AWAITING_RELEASE = 'awaiting_release';

/**
 * The student's view of their own submission. A released result passes
 * through. A draft loses every field ranking wrote: the AI score (and so the
 * band derived from it), the rationale and flags, and the "scored" status,
 * which goes back to what grading had said.
 */
export function withheldUntilRelease<T extends RankedFields>(submission: T, released: boolean) {
  if (released) return { ...submission, resultsReleased: true };

  const touchedByRanking = submission.status === 'scored'
    || submission.rankingStatus === 'ranked'
    || (submission.aiScore !== null && submission.aiScore !== undefined);
  if (!touchedByRanking) return { ...submission, resultsReleased: false };

  const gradedStatus = submission.status === 'scored'
    ? (submission.correctnessGatePassed === false ? 'failed_gate' : 'submitted')
    : submission.status;
  return {
    ...submission,
    status: gradedStatus,
    aiScore: null,
    aiRationale: null,
    aiFlags: [],
    aiInjectionFlagged: false,
    aiInjectionReason: null,
    rankingStatus: submission.rankingStatus === 'ranked' ? AWAITING_RELEASE : submission.rankingStatus,
    resultsReleased: false,
  };
}

export type RankNoticeKind = 'ready' | 'failed';

/**
 * The email to the challenge owner. It says what happened and where to go, and
 * never carries a result: no score, rank, candidate or pass rate.
 */
export function rankNoticeEmail({ kind, title, appBaseUrl }: { kind: RankNoticeKind; title: string; appBaseUrl: string }) {
  const url = `${appBaseUrl}/problem-statements`;
  const links = [{ url }];
  if (kind === 'ready') {
    return {
      links,
      subject: `"${title}" is ready to review`,
      body: [
        `The challenge "${title}" has closed and ranking has finished. It is ready to review.`,
        '',
        'Students cannot see the results until you release them.',
        '',
        `Open the challenge to review and release: ${url}`,
      ].join('\n'),
    };
  }
  return {
    links,
    subject: `Ranking for "${title}" could not finish`,
    body: [
      `The challenge "${title}" has closed, but ranking could not finish after several tries.`,
      'Nothing was lost: every submission is still there.',
      '',
      `Open the challenge and click Retry ranking: ${url}`,
    ].join('\n'),
  };
}

export interface RankingCounts {
  ranked: number;
  failed: number;
  queued: number;
  ranking: number;
  /** Submissions the AI judge could not score yet; each blocks the release until its retry. */
  judgeFailed?: number;
  /** AI review unavailable after MAX_JUDGE_ATTEMPTS: no score, released past once the owner confirms (D-65). */
  aiUnavailable?: number;
}

export type RankingState = 'not_ranked' | 'running' | 'ranked' | 'failed';

/** How far a challenge's ranking has got: `ranked` of the `total` in the queue's hands. */
export interface RankingProgress {
  ranked: number;
  total: number;
}

export function rankingProgressOf(counts: RankingCounts): RankingProgress {
  return {
    ranked: counts.ranked,
    total: counts.ranked + counts.queued + counts.ranking + counts.failed + (counts.judgeFailed ?? 0) + (counts.aiUnavailable ?? 0),
  };
}

/** "12 of 30 ranked", or null when there is nothing to rank. */
export function rankedProgressText(progress: RankingProgress | null | undefined): string | null {
  if (!progress || progress.total <= 0) return null;
  return `${progress.ranked} of ${progress.total} ranked`;
}

/**
 * The one ranking state a reviewer sees for a challenge. A failure wins over
 * an earlier success: a job that failed, or a submission given up on after
 * every retry, must be on screen with a retry, never hidden behind "ranked".
 */
export function rankingStateOf({ runningJob, latestJob, counts }: {
  runningJob: { status?: string } | null;
  latestJob: { status?: string; error?: string | null } | null;
  counts: RankingCounts;
}): { state: RankingState; error: string | null } {
  if (runningJob) return { state: 'running', error: null };
  if (latestJob?.status === 'failed') {
    return { state: 'failed', error: latestJob.error ?? 'Ranking could not be completed.' };
  }
  if ((counts.judgeFailed ?? 0) > 0) {
    return {
      state: 'failed',
      error: `The AI judge could not score ${counts.judgeFailed} submission(s) yet. Ranking tries them again automatically, or you can retry now, before you release results.`,
    };
  }
  if (counts.failed > 0) {
    return { state: 'failed', error: `Ranking could not be completed for ${counts.failed} submission(s).` };
  }
  if (latestJob?.status === 'done' || counts.ranked > 0) return { state: 'ranked', error: null };
  return { state: 'not_ranked', error: null };
}
