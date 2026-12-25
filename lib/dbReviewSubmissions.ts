import { Types } from 'mongoose';

import DbProblem from '@/models/dbProblem';
import DbSubmission from '@/models/dbSubmission';
import type { AccessUser } from '@/lib/access';
import { blindExportRow, blindReviewRow, blindStudentFields, isShortlisted } from '@/lib/blindReview';
import { integrityByStudent } from '@/lib/integrityStore';
import type { RankedExportRow } from '@/lib/rankedExport';
import { REVIEW_PAGE_SIZE_DEFAULT } from '@/lib/reviewPaging';
import { attachShortlistedIdentities, findOwnedProblem, MAX_EXPORT_ROWS, setSubmissionShortlisted } from '@/lib/reviewSubmissions';
import { ownedProblemFilter } from '@/lib/scope';

/**
 * What the owner of a SQL or MongoDB challenge sees of its submissions, under
 * the blind rules of lib/blindReview.
 */

/** Right answers first, and among those the earliest. The model has the matching index. */
const RANKED_ORDER = { passed: -1, submittedAt: 1, _id: 1 } as const;

type Reviewer = Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>;

interface RankedRow extends Record<string, unknown> {
  _id: unknown;
  rank: number | null;
  passed: boolean;
  submittedAt?: Date | null;
  shortlistedAt?: Date | null;
  studentId?: { _id?: unknown; username?: string; email?: string } | null;
}

/** The database challenge if this reviewer owns it (lib/scope ownedProblemFilter), else null. */
export async function findOwnedDbProblem(user: Reviewer, problemId: string): Promise<{ _id: Types.ObjectId } | null> {
  const ownerScope = ownedProblemFilter(user);
  if (!ownerScope || !Types.ObjectId.isValid(problemId)) return null;
  return DbProblem.findOne({ _id: problemId, ...ownerScope }).select('_id').lean() as unknown as Promise<{ _id: Types.ObjectId } | null>;
}

/** Shortlist a submission of either kind of challenge, or undo it. Null when the reviewer does not own it. */
export async function shortlistOwnedSubmission(user: Reviewer, problemId: string, submissionId: string, shortlisted: boolean) {
  const coding = await findOwnedProblem(user, problemId);
  if (coding) return setSubmissionShortlisted(coding, submissionId, user.userId.toString(), shortlisted);
  const database = await findOwnedDbProblem(user, problemId);
  return database ? setSubmissionShortlisted(database, submissionId, user.userId.toString(), shortlisted, DbSubmission) : null;
}

/** Ranked rows. A wrong answer has no rank, as a coding submission that passes nothing has none. */
async function rankedRows(
  problem: { _id: unknown }, fields: string, viewerRole: string | undefined, skip: number, limit: number,
): Promise<RankedRow[]> {
  const rows = await DbSubmission.find({ problemId: problem._id })
    .select(`${fields} studentId passed submittedAt shortlistedAt`)
    .sort(RANKED_ORDER)
    .skip(skip)
    .limit(limit)
    .populate('studentId', blindStudentFields(viewerRole))
    .lean();
  // Right answers sort first, so a right answer's rank is its place in the whole list.
  return await attachShortlistedIdentities(
    rows.map((row, index) => ({ ...row, rank: row.passed ? skip + index + 1 : null })),
    viewerRole,
  ) as RankedRow[];
}

/** One page of the ranked list. No row carries the student id, whoever reads it. */
export async function listDbSubmissions(
  problem: { _id: unknown }, viewerRole: string | undefined, page = 1, pageSize = REVIEW_PAGE_SIZE_DEFAULT,
) {
  const skip = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    rankedRows(problem, 'query actualResult error status', viewerRole, skip, pageSize),
    DbSubmission.countDocuments({ problemId: problem._id }),
  ]);
  const integrity = await integrityByStudent(problem._id, rows.map((row) => String(row.studentId?._id ?? '')));
  return {
    submissions: rows.map((row) => {
      const { studentId: _studentId, shortlistedAt: _shortlistedAt, ...visible } = blindReviewRow(row, { viewerRole }) as Record<string, unknown>;
      return { ...visible, id: String(row._id), error: row.error ?? null, integrity: integrity.get(String(row.studentId?._id ?? '')) ?? null };
    }) as Array<Record<string, unknown>>,
    page,
    pageSize,
    total,
    hasMore: skip + rows.length < total,
  };
}

/** The same list for the CSV download, without the queries. */
export async function exportDbRows(problem: { _id: unknown }, viewerRole?: string): Promise<RankedExportRow[]> {
  const rows = await rankedRows(problem, '', viewerRole, 0, MAX_EXPORT_ROWS);
  return rows.map((row) => blindExportRow({
    rank: row.rank,
    name: row.studentId?.username ?? '',
    contact: row.studentId?.email ?? '',
    passPercent: row.passed ? 100 : 0,
    attemptsUsed: 1,
    aiScore: null,
    flags: [],
    lastSubmittedAt: row.submittedAt ?? null,
  }, { viewerRole, shortlisted: isShortlisted(row) }));
}
