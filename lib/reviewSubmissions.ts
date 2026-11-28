import { Types } from 'mongoose';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import '@/models/user';
import { ownedProblemFilter } from '@/lib/scope';
import type { AccessUser } from '@/lib/access';
import { assignRanks, RANKED_LIST_SORT } from '@/lib/submissionAttempts';
import { REVIEW_ROW_FIELDS } from '@/lib/reviewPaging';

/** The problem if this reviewer owns it (lib/scope ownedProblemFilter), else null. */
export async function findOwnedProblem(user: Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>, problemId: string) {
  const ownerScope = ownedProblemFilter(user);
  if (!ownerScope || !Types.ObjectId.isValid(problemId)) return null;
  return Problem.findOne({ _id: problemId, ...ownerScope }).select('_id problemFormat').lean();
}

/** One page of the ranked list: row fields only, ranks continuing across pages. */
export async function listProblemSubmissions(problem: { _id: unknown; problemFormat?: string }, page: number, pageSize: number) {
  const filter = { problemId: problem._id };
  const skip = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    Submission.find(filter)
      .select(REVIEW_ROW_FIELDS)
      .populate('studentId', 'username collegeName')
      .sort(RANKED_LIST_SORT)
      .skip(skip)
      .limit(pageSize)
      .lean(),
    Submission.countDocuments(filter),
  ]);
  return {
    submissions: assignRanks(rows as any[], problem.problemFormat === 'coding', skip),
    page,
    pageSize,
    total,
    hasMore: skip + rows.length < total,
  };
}

/** Full detail of one submission on an owned problem: code, per-test results, attempts. */
export async function getProblemSubmission(problem: { _id: unknown }, submissionId: string) {
  if (!Types.ObjectId.isValid(submissionId)) return null;
  return Submission.findOne({ _id: submissionId, problemId: problem._id })
    .select('_id studentId code language content fileUrl fileType testResults correctnessScore submittedAt attempts')
    .populate('studentId', 'username collegeName')
    .lean();
}
