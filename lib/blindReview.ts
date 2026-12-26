/**
 * Blind review (Phase A step 8).
 *
 * A company sees the skills and the work, and not who did it, until it
 * shortlists that candidate. The point is that the first judgement is about
 * the work: a name carries a college, a gender, a caste and a region with it,
 * and none of those belong in the decision the ranked list is for.
 *
 * Enforced in the server's response, not in the interface. Two layers:
 *  - `blindStudentFields` means a company's query never asks the database for
 *    an identifying field, so a caller that forgets to strip has nothing to
 *    leak;
 *  - `blindReviewRow` strips anyway, because defence in depth is cheap here.
 *
 * Mentors and admins are not blinded. A mentor advises the students of their
 * own college and already knows them; blinding them would remove the point of
 * the list without protecting anyone.
 */

/** Fields that identify a person. None of these reach an unshortlisted row. */
export const IDENTITY_FIELDS = ['name', 'email', 'collegeName', 'studentId'] as const;

/** Roles that see candidates as people rather than as work. */
const SIGHTED_ROLES = new Set(['mentor', 'admin']);

export function blindCandidateLabel(rank: number | null | undefined): string {
  return typeof rank === 'number' && Number.isFinite(rank) ? `Candidate #${rank}` : 'Candidate';
}

/**
 * Whether a company has shortlisted this submission. A shortlist is a date; a
 * truthy value that is not a date is not a shortlist, so a stray `true` in the
 * database cannot reveal a student.
 */
export function isShortlisted(row: { shortlistedAt?: unknown } | null | undefined): boolean {
  const value = row?.shortlistedAt;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (typeof value === 'string') return !Number.isNaN(new Date(value).getTime());
  return false;
}

/**
 * Which student fields a reviewer's query may select. A company gets none: the
 * populate exists only so the row shape stays the same.
 */
export function blindStudentFields(viewerRole: string | undefined): string {
  return SIGHTED_ROLES.has(viewerRole ?? '') ? 'username email collegeName' : '_id';
}

export interface BlindReviewOptions {
  viewerRole?: string;
  /** The number to call an unranked candidate by (a written answer, D-77). */
  candidateNumber?: number;
}

interface PopulatedStudent {
  username?: string;
  email?: string;
  collegeName?: string;
}

interface BlindableRow {
  rank?: number | null;
  shortlistedAt?: unknown;
  studentId?: PopulatedStudent | unknown;
}

/**
 * One reviewer row, blinded unless the viewer is sighted or the candidate is
 * shortlisted. Default deny: an unrecognised role is treated as a company.
 */
export function blindReviewRow<T extends BlindableRow>(row: T, options: BlindReviewOptions) {
  const sighted = SIGHTED_ROLES.has(options?.viewerRole ?? '');
  const shortlisted = isShortlisted(row);
  const student: PopulatedStudent | null =
    row?.studentId && typeof row.studentId === 'object' ? (row.studentId as PopulatedStudent) : null;

  const identity = {
    ...(student?.username ? { name: student.username } : {}),
    ...(student?.email ? { email: student.email } : {}),
    ...(student?.collegeName ? { collegeName: student.collegeName } : {}),
  };
  const label = { candidateLabel: blindCandidateLabel(options?.candidateNumber ?? row?.rank), shortlisted };

  // A mentor's row keeps its original shape, `studentId` included: their
  // interface already reads the populated student and blinding them would
  // break the screen without protecting anyone.
  if (sighted) return { ...row, ...label, ...identity };

  // A company's row never carries the student id, which is an identifier in
  // its own right, whether or not the candidate has been shortlisted.
  const { studentId: _studentId, ...rest } = row;
  if (!shortlisted) return { ...rest, ...label };
  return { ...rest, ...label, ...identity };
}

/**
 * One CSV row. The name column keeps the candidate label rather than going
 * blank, so a company exporting a list can still talk about row 4 with us.
 */
export function blindExportRow<T extends { rank?: number | null; name?: string; contact?: string }>(
  row: T,
  options: BlindReviewOptions & { shortlisted: boolean }
): T {
  if (SIGHTED_ROLES.has(options?.viewerRole ?? '') || options?.shortlisted) return row;
  return { ...row, name: blindCandidateLabel(options?.candidateNumber ?? row.rank), contact: '' };
}
