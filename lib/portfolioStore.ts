/**
 * Database side of the student portfolio. Every query is scoped to the calling
 * student's own id — a student can only ever read or publish their own
 * submissions — which is why the portfolio routes never touch a model directly.
 *
 * No outbound calls: see lib/portfolio.ts for why the feature is download-only.
 */

import { Types } from 'mongoose';

import Submission from '@/models/submission';
import User from '@/models/user';
import { attemptsUsed } from './submissionAttempts';
import { eligibleForPortfolio, PORTFOLIO_MAX_ITEMS, type PortfolioSubmission } from './portfolio';

export interface StoredPortfolioSettings {
  enabled: boolean;
  headline: string;
  includedSubmissionIds: string[];
}

/** Only the fields the portfolio reads. Hidden test results are never selected. */
const SUBMISSION_FIELDS = 'code language correctnessScore submittedAt runOnly attempts.attemptNo problemId';

function toSettings(raw: unknown): StoredPortfolioSettings {
  const portfolio = (raw ?? {}) as Partial<{
    enabled: boolean;
    headline: string;
    includedSubmissionIds: unknown[];
  }>;
  return {
    enabled: portfolio.enabled === true,
    headline: typeof portfolio.headline === 'string' ? portfolio.headline : '',
    includedSubmissionIds: Array.isArray(portfolio.includedSubmissionIds)
      ? portfolio.includedSubmissionIds.map((id) => String(id))
      : [],
  };
}

export interface PortfolioOwnerRecord {
  username: string;
  profileId: string;
  settings: StoredPortfolioSettings;
}

/** The student's own portfolio settings. Null when the user no longer exists. */
export async function loadPortfolioOwner(studentId: string): Promise<PortfolioOwnerRecord | null> {
  const user = await User.findById(studentId).select('username profileId portfolio').lean<{
    username?: string;
    profileId?: string;
    portfolio?: unknown;
  } | null>();
  if (!user) return null;
  return {
    username: user.username ?? '',
    profileId: user.profileId ?? '',
    settings: toSettings(user.portfolio),
  };
}

/** The student's own graded coding submissions, newest first. */
export async function loadPortfolioCandidates(studentId: string): Promise<PortfolioSubmission[]> {
  const submissions = await Submission.find({ studentId: new Types.ObjectId(studentId) })
    .select(SUBMISSION_FIELDS)
    .populate('problemId', 'title difficulty problemFormat')
    .sort({ submittedAt: -1 })
    .limit(200)
    .lean();

  return submissions
    .map((submission: Record<string, unknown>) => {
      const problem = submission.problemId as Record<string, unknown> | null;
      return {
        _id: String(submission._id),
        code: (submission.code as string | null) ?? null,
        language: (submission.language as string | null) ?? null,
        correctnessScore: (submission.correctnessScore as number | null) ?? null,
        attemptsUsed: attemptsUsed(submission as { attempts?: unknown }),
        submittedAt: (submission.submittedAt as Date | null) ?? null,
        runOnly: (submission.runOnly as boolean | null) ?? false,
        problem: problem
          ? {
              _id: String(problem._id),
              title: (problem.title as string | null) ?? null,
              difficulty: (problem.difficulty as string | null) ?? null,
              problemFormat: (problem.problemFormat as string | null) ?? null,
            }
          : null,
      } satisfies PortfolioSubmission;
    })
    .filter((submission) => eligibleForPortfolio(submission));
}

/**
 * Save the student's own settings. Ids the student does not own, or that are not
 * eligible, are dropped rather than trusted: a client cannot publish another
 * student's work by naming its id.
 */
export async function savePortfolioSettings(
  studentId: string,
  requested: { enabled?: boolean; headline?: string; includedSubmissionIds?: string[] }
): Promise<StoredPortfolioSettings> {
  const owner = await loadPortfolioOwner(studentId);
  if (!owner) throw new Error('User not found');

  const next: StoredPortfolioSettings = {
    enabled: requested.enabled ?? owner.settings.enabled,
    headline: (requested.headline ?? owner.settings.headline).trim(),
    includedSubmissionIds: owner.settings.includedSubmissionIds,
  };

  if (requested.includedSubmissionIds) {
    const candidates = await loadPortfolioCandidates(studentId);
    const ownIds = new Set(candidates.map((submission) => String(submission._id)));
    next.includedSubmissionIds = requested.includedSubmissionIds
      .map((id) => String(id))
      .filter((id, index, all) => ownIds.has(id) && all.indexOf(id) === index)
      .slice(0, PORTFOLIO_MAX_ITEMS);
  }

  await User.updateOne(
    { _id: new Types.ObjectId(studentId) },
    {
      $set: {
        'portfolio.enabled': next.enabled,
        'portfolio.headline': next.headline,
        'portfolio.includedSubmissionIds': next.includedSubmissionIds.map((id) => new Types.ObjectId(id)),
      },
    }
  );

  return next;
}
