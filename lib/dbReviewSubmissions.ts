import { Types } from 'mongoose';

import DbProblem from '@/models/dbProblem';
import DbSubmission from '@/models/dbSubmission';
import type { AccessUser } from '@/lib/access';
import { blindExportRow, blindReviewRow, blindStudentFields, isShortlisted } from '@/lib/blindReview';
import { integrityByStudent } from '@/lib/integrityStore';
import type { RankedExportRow } from '@/lib/rankedExport';
import { attachShortlistedIdentities, MAX_EXPORT_ROWS } from '@/lib/reviewSubmissions';
import { ownedProblemFilter } from '@/lib/scope';

/**
 * What the owner of a SQL or MongoDB challenge sees of its submissions, under
 * the blind rules of lib/blindReview. Shortlisting itself is
 * `setSubmissionShortlisted` in lib/reviewSubmissions, the same one coding uses.
 */

/** Right answers first, and among those the earliest. The model has the matching index. */
const RANKED_ORDER = { passed: -1, submittedAt: 1, _id: 1 } as const;

type Row = Record<string, any>;

/** The database challenge if this reviewer owns it (lib/scope ownedProblemFilter), else null. */
export async function findOwnedDbProblem(
  user: Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>,
  problemId: string,
): Promise<{ _id: Types.ObjectId } | null> {
  const ownerScope = ownedProblemFilter(user);
  if (!ownerScope || !Types.ObjectId.isValid(problemId)) return null;
  return DbProblem.findOne({ _id: problemId, ...ownerScope }).select('_id').lean() as unknown as Promise<{ _id: Types.ObjectId } | null>;
}

/** Ranked rows. A wrong answer has no rank, as a coding submission that passes nothing has none. */
async function rankedRows(problem: { _id: unknown }, fields: string, viewerRole: string | undefined, limit: number): Promise<Row[]> {
  const rows = await DbSubmission.find({ problemId: problem._id })
    .select(`${fields} studentId passed submittedAt shortlistedAt`)
    .sort(RANKED_ORDER)
    .limit(limit)
    .populate('studentId', blindStudentFields(viewerRole))
    .lean();
  return attachShortlistedIdentities(
    rows.map((row, index) => ({ ...row, rank: row.passed ? index + 1 : null })),
    viewerRole,
  );
}

/** The ranked list. No row carries the student id, whoever reads it. */
export async function listDbSubmissions(problem: { _id: unknown }, viewerRole?: string) {
  const rows = await rankedRows(problem, 'query actualResult error status', viewerRole, MAX_EXPORT_ROWS);
  const integrity = await integrityByStudent(problem._id, rows.map((row) => String(row.studentId?._id ?? '')));
  return {
    submissions: rows.map((row) => {
      const { studentId: _studentId, shortlistedAt: _shortlistedAt, ...visible } = blindReviewRow(row, { viewerRole }) as Row;
      return { ...visible, id: String(row._id), error: row.error ?? null, integrity: integrity.get(String(row.studentId?._id ?? '')) ?? null };
    }) as Row[],
  };
}

/** The same list for the CSV download, without the queries. */
export async function exportDbRows(problem: { _id: unknown }, viewerRole?: string): Promise<RankedExportRow[]> {
  const rows = await rankedRows(problem, '', viewerRole, MAX_EXPORT_ROWS);
  return rows.map((row) => blindExportRow({
    rank: row.rank as number | null,
    name: row.studentId?.username ?? '',
    contact: row.studentId?.email ?? '',
    passPercent: row.passed ? 100 : 0,
    attemptsUsed: 1,
    aiScore: null,
    flags: [],
    lastSubmittedAt: row.submittedAt ?? null,
  }, { viewerRole, shortlisted: isShortlisted(row) }));
}
