/**
 * Submission attempts: one submission document per student per problem, with
 * every graded try stored in `attempts[]`. Top-level fields (code, language,
 * testResults, correctnessScore, status, submittedAt) mirror the best attempt:
 * highest pass rate, ties keep the earliest. Documents written before attempts
 * existed have no `attempts` array and count as one attempt.
 *
 * Pure helpers only; no database or route imports.
 */

import { publicScoreView, tierOfPassRate } from '@/lib/correctnessTier';
import { tierFeedback } from '@/lib/tierFeedback';

export const DEFAULT_MAX_ATTEMPTS = 3;
export const MAX_ATTEMPTS_CEILING = 10;

export interface AttemptLimitProblem {
  problemFormat?: string | null;
  timeLimit?: number | null;
  maxAttempts?: number | null;
}

/** Timed tests and non-coding problems allow one attempt; coding challenges use their setting. */
export function maxAttemptsFor(problem: AttemptLimitProblem): number {
  if (problem.problemFormat !== 'coding') return 1;
  if (typeof problem.timeLimit === 'number' && problem.timeLimit > 0) return 1;
  const configured = problem.maxAttempts;
  return typeof configured === 'number' && Number.isInteger(configured) && configured >= 1 && configured <= MAX_ATTEMPTS_CEILING
    ? configured
    : DEFAULT_MAX_ATTEMPTS;
}

/** Attempts already used by an existing submission document (legacy documents count as one). */
export function attemptsUsed(submission: { attempts?: unknown } | null | undefined): number {
  if (!submission) return 0;
  return Array.isArray(submission.attempts) && submission.attempts.length > 0 ? submission.attempts.length : 1;
}

/** Any passing test makes a coding submission rankable; 0% stays visible but unranked. */
export function statusForPassRate(passRate: number): 'submitted' | 'failed_gate' {
  return passRate > 0 ? 'submitted' : 'failed_gate';
}

export interface GradedTestResult {
  input?: string;
  expectedOutput?: string;
  actualOutput?: string;
  passed: boolean;
  hidden?: boolean;
  time?: number | null;
  memory?: number | null;
  verdict?: string | null;
}

export interface NewAttempt {
  code: string;
  language: string;
  testResults: GradedTestResult[];
  passRate: number;
  createdAt: Date;
}

/**
 * Filter and update pipeline that appends one attempt and, only when it beats the
 * current best, moves the top-level fields to it. The filter refuses the write once
 * the cap is reached, so concurrent resubmits cannot exceed it. All client-derived
 * values are wrapped in $literal so code such as "$where" is never read as a field path.
 */
export function buildAttemptPushUpdate(match: Record<string, unknown>, attempt: NewAttempt, cap: number) {
  const storedAttempts = { $ifNull: ['$attempts', []] };
  const hasAttempts = { $gt: [{ $size: storedAttempts }, 0] };
  const usedCount = { $cond: [hasAttempts, { $size: storedAttempts }, 1] };
  const legacyAttempt = {
    attemptNo: 1,
    code: '$code',
    language: '$language',
    testResults: { $ifNull: ['$testResults', []] },
    passRate: { $ifNull: ['$correctnessScore', 0] },
    createdAt: '$submittedAt',
  };
  const better = { $gt: [attempt.passRate, { $ifNull: ['$correctnessScore', -1] }] };
  const pick = (next: unknown, field: string) => ({ $cond: [better, { $literal: next }, `$${field}`] });

  const filter = { ...match, $expr: { $lt: [usedCount, cap] } };
  const pipeline = [{
    $set: {
      attempts: {
        $concatArrays: [
          { $cond: [hasAttempts, '$attempts', [legacyAttempt]] },
          [{ $mergeObjects: [{ $literal: attempt }, { attemptNo: { $add: [usedCount, 1] } }] }],
        ],
      },
      // A quiz number never outlives a resubmission (D-67).
      explainScore: null,
      code: pick(attempt.code, 'code'),
      language: pick(attempt.language, 'language'),
      testResults: pick(attempt.testResults, 'testResults'),
      correctnessScore: pick(attempt.passRate, 'correctnessScore'),
      // Written with the score it comes from, so the two can never disagree.
      correctnessTier: pick(tierOfPassRate(attempt.passRate), 'correctnessTier'),
      correctnessGatePassed: pick(attempt.passRate === 1, 'correctnessGatePassed'),
      status: pick(statusForPassRate(attempt.passRate), 'status'),
      submittedAt: pick(attempt.createdAt, 'submittedAt'),
      rankStale: {
        $or: [
          { $ifNull: ['$rankStale', false] },
          { $and: [better, { $ne: [{ $ifNull: ['$aiScore', null] }, null] }] },
        ],
      },
      // A better attempt of one the judge gave up on gets its own AI review
      // and its own MAX_JUDGE_ATTEMPTS (D-65); any other status stays.
      rankingStatus: {
        $cond: [{ $and: [better, { $in: [{ $ifNull: ['$rankingStatus', null] }, ['judge_failed', 'ai_unavailable']] }] }, 'unranked', '$rankingStatus'],
      },
      judgeAttempts: { $cond: [better, 0, { $ifNull: ['$judgeAttempts', 0] }] },
      updatedAt: { $literal: attempt.createdAt },
    },
  }];
  return { filter, pipeline };
}

type AnyResult = GradedTestResult & Record<string, unknown>;

/** Hidden cases show students only pass/fail and the verdict, never input or output. */
export function studentSafeTestResults(results: unknown): GradedTestResult[] {
  if (!Array.isArray(results)) return [];
  return results.map((raw: AnyResult) => {
    const verdict = raw?.verdict ? { verdict: raw.verdict } : {};
    return raw?.hidden
      ? { passed: Boolean(raw.passed), hidden: true, ...verdict }
      : {
          input: raw?.input, expectedOutput: raw?.expectedOutput, actualOutput: raw?.actualOutput,
          passed: Boolean(raw?.passed), hidden: false, time: raw?.time ?? null, memory: raw?.memory ?? null, ...verdict,
        };
  });
}

/**
 * Student view of their own submission: hidden-case details removed everywhere,
 * including attempts. Agent flags, the re-rank marker and the AI rationale are
 * reviewer-only (the rationale is written with classmates' code in the prompt).
 * So is the shortlist, before and after release: hearing about it is the company's decision.
 */
export function studentSafeSubmission<T extends Record<string, any>>(submission: T) {
  // rankingStatus stays: a student is told their ranking is still running.
  // The attempt count and the retry time are our scheduling, not theirs.
  const {
    attempts, testResults, aiFlags: _aiFlags, rankStale: _rankStale, aiRationale: _aiRationale,
    aiInjectionReason: _aiInjectionReason,
    rankingAttempts: _rankingAttempts, rankingRetryAt: _rankingRetryAt, judgeAttempts: _judgeAttempts,
    stageProgress: _stageProgress, stageRevision: _stageRevision,
    shortlistedAt: _shortlistedAt, shortlistedBy: _shortlistedBy,
    // The panel's advisory note on a written answer is for the owner only (D-77).
    advisoryNote: _advisoryNote, ...rest
  } = submission;
  // publicScoreView removes the raw panel score and leaves the tier and a band:
  // a student is told where their work stands, not handed a number to argue
  // about that three identical panel runs would have moved anyway.
  return {
    // aiFlags goes in only so a flag from before D-63 still hides the band;
    // publicScoreView removes it again.
    ...publicScoreView({ ...rest, aiFlags: _aiFlags }),
    // Feedback generated from the correctness tier, which came from running
    // hidden tests. Never the panel's score: see lib/tierFeedback.
    // The wording is about tests, so a submission that ran none (D-77) gets none.
    feedback: rest.answerKind ? null : tierFeedback(
      typeof rest.correctnessTier === 'number' ? rest.correctnessTier : tierOfPassRate(rest.correctnessScore),
    ),
    testResults: studentSafeTestResults(testResults),
    attempts: Array.isArray(attempts)
      ? attempts.map((attempt: any) => ({
          attemptNo: attempt.attemptNo, language: attempt.language, passRate: attempt.passRate,
          createdAt: attempt.createdAt, code: attempt.code, testResults: studentSafeTestResults(attempt.testResults),
        }))
      : [],
  };
}

/** Ranked-list order lives in lib/correctnessTier: correctness tier, then the panel. */
export { RANKED_LIST_SORT } from '@/lib/correctnessTier';

/**
 * Number the already-sorted list (or one page of it, starting after `offset` rows). Coding submissions rank once they pass at least
 * one test; open-ended ones once the agents scored them. Others get rank null.
 */
export function assignRanks<T extends { correctnessScore?: number | null; status?: string | null; stagesCompleted?: number }>(
  sortedSubmissions: T[], isCoding: boolean, offset = 0,
): Array<T & { rank: number | null }> {
  // Rankable rows sort before unranked ones, so on a later page numbering
  // continues from the number of rows skipped.
  let next = offset + 1;
  return sortedSubmissions.map((submission) => {
    const rankable = isCoding ? (submission.stagesCompleted ?? 0) > 0 || (submission.correctnessScore ?? 0) > 0 : submission.status === 'scored';
    return { ...submission, rank: rankable ? next++ : null };
  });
}

/** The attempt the top-level fields mirror: highest pass rate, earliest on ties. */
export function bestAttemptOf<T extends { passRate?: number | null; createdAt?: Date | string | null }>(attempts: T[]): T | null {
  let best: T | null = null;
  for (const attempt of attempts) {
    if (!best) { best = attempt; continue; }
    const rate = attempt.passRate ?? 0;
    const bestRate = best.passRate ?? 0;
    const earlier = new Date(attempt.createdAt ?? 0).getTime() < new Date(best.createdAt ?? 0).getTime();
    if (rate > bestRate || (rate === bestRate && earlier)) best = attempt;
  }
  return best;
}
