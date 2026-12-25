import Submission from '@/models/submission';
import User from '@/models/user';
import { blindCandidateLabel, blindStudentFields, isShortlisted } from '@/lib/blindReview';
import { correctnessTierStage, RANKED_LIST_SORT } from '@/lib/correctnessTier';
import { assignRanks } from '@/lib/submissionAttempts';

export interface CandidateName {
  name: string;
  college: string | null;
}

/**
 * What a reviewer may call each of these students, for the notes shown beside
 * the ranked list (similar work, attack attempts, AI prompts).
 *
 * The same rule as the list itself (lib/blindReview): a mentor reads names. A
 * company reads the label its list shows, and a name only once it shortlisted
 * that candidate. Names it may not have are never read from the database. An
 * unknown role is treated as a company.
 */
export async function candidateNames(
  problem: { _id: unknown; problemFormat?: string | null },
  studentIds: string[],
  viewerRole?: string,
): Promise<Map<string, CandidateName>> {
  const wanted = new Set(studentIds);
  const names = new Map<string, CandidateName>();
  if (wanted.size === 0) return names;

  let visible = [...wanted];
  if (blindStudentFields(viewerRole) === '_id') {
    const rows = await Submission.aggregate([
      { $match: { problemId: problem._id } },
      correctnessTierStage(),
      { $sort: RANKED_LIST_SORT as unknown as Record<string, 1 | -1> },
      { $project: { studentId: 1, shortlistedAt: 1, status: 1, stagesCompleted: 1, correctnessScore: 1 } },
    ]);
    const shortlisted = new Set<string>();
    for (const row of assignRanks(rows, problem.problemFormat === 'coding')) {
      const id = String(row.studentId);
      names.set(id, { name: blindCandidateLabel(row.rank), college: null });
      if (isShortlisted(row)) shortlisted.add(id);
    }
    visible = visible.filter((id) => shortlisted.has(id));
  }

  if (visible.length > 0) {
    const students = await User.find({ _id: { $in: visible } }).select('username collegeName').lean();
    for (const student of students) {
      names.set(String(student._id), { name: student.username ?? 'Unknown student', college: student.collegeName ?? null });
    }
  }
  return names;
}

/** The label for a student `candidateNames` did not return: a deleted account, or one with no submission. */
export function unnamedCandidate(viewerRole?: string): string {
  return blindStudentFields(viewerRole) === '_id' ? blindCandidateLabel(null) : 'Unknown student';
}
