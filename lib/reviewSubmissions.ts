import { Types } from 'mongoose';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import '@/models/user';
import { ownedProblemFilter } from '@/lib/scope';
import type { AccessUser } from '@/lib/access';
import { assignRanks, attemptsUsed } from '@/lib/submissionAttempts';
import { correctnessTierStage, RANKED_LIST_SORT } from '@/lib/correctnessTier';
import type { RankedExportRow } from '@/lib/rankedExport';
import { REVIEW_ROW_FIELDS } from '@/lib/reviewPaging';

/**
 * One page of submissions in ranked order: correctness tier, then the panel's
 * score, then the earliest submission.
 *
 * An aggregation rather than find().sort(), because the tier has to be derived
 * for any row that does not carry it - a row with the field missing sorts below
 * every number in MongoDB and would reorder the page around it. The student is
 * populated after the fact, which aggregation cannot do for us.
 */
async function rankedPage(
  filter: Record<string, unknown>,
  fields: string,
  skip: number,
  limit: number,
  studentFields = 'username collegeName',
) {
  const projection: Record<string, 1> = {};
  for (const field of fields.split(/\s+/).filter(Boolean)) projection[field] = 1;

  const rows = await Submission.aggregate([
    { $match: filter },
    correctnessTierStage(),
    { $sort: RANKED_LIST_SORT as unknown as Record<string, 1 | -1> },
    ...(skip > 0 ? [{ $skip: skip }] : []),
    { $limit: limit },
    { $project: projection },
  ]);
  return Submission.populate(rows, { path: 'studentId', select: studentFields });
}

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
    rankedPage(filter, REVIEW_ROW_FIELDS, skip, pageSize),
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

/** Most rows one export returns (a pilot cohort is far smaller). */
const MAX_EXPORT_ROWS = 5000;

/**
 * The full ranked list for a CSV export: rank, name, contact, pass %, attempts used,
 * AI score, flags and last submission time. Selects no code or test results.
 */
export async function exportRankedRows(problem: { _id: unknown; problemFormat?: string }): Promise<RankedExportRow[]> {
  const rows = await rankedPage(
    { problemId: problem._id },
    'studentId correctnessScore correctnessTier aiScore explainScore aiFlags status submittedAt attempts.createdAt',
    0,
    MAX_EXPORT_ROWS,
    'username email',
  ) as any[];
  return assignRanks(rows, problem.problemFormat === 'coding').map((row: any) => {
    const times = (Array.isArray(row.attempts) && row.attempts.length ? row.attempts.map((attempt: any) => attempt.createdAt) : [row.submittedAt])
      .filter(Boolean)
      .map((value: Date | string) => new Date(value).getTime());
    return {
      rank: row.rank,
      name: row.studentId?.username ?? '',
      contact: row.studentId?.email ?? '',
      passPercent: typeof row.correctnessScore === 'number' ? Math.round(row.correctnessScore * 100) : null,
      attemptsUsed: attemptsUsed(row),
      aiScore: typeof row.aiScore === 'number' ? row.aiScore : null,
      explainScore: typeof row.explainScore === 'number' ? row.explainScore : null,
      flags: Array.isArray(row.aiFlags) ? row.aiFlags : [],
      lastSubmittedAt: times.length ? new Date(Math.max(...times)) : null,
    };
  });
}
