/**
 * Turning similarity scores into what a mentor is shown (spec 2).
 *
 * A finding names two students and how similar their work is. It carries no
 * code, no verdict and no penalty: spec 2 is explicit that this never
 * auto-rejects anybody, so there is nothing in a finding that any other code
 * path could act on. Reading the two programs is a second, deliberate request.
 */

import type { SimilarityPair } from './codeSimilarity';

/**
 * Most submissions compared in one request. The comparison is quadratic, so
 * this is a cap on work, not a product decision; a pilot cohort is far smaller.
 */
export const MAX_COMPARED_SUBMISSIONS = 300;

export interface SimilarityFinding {
  similarityPercent: number;
  students: Array<{ id: string; name: string; college: string | null }>;
  submissionIds: [string, string];
}

interface StudentRecord {
  _id: unknown;
  username?: string | null;
  collegeName?: string | null;
}

export function namedFindings(pairs: SimilarityPair[], students: StudentRecord[]): SimilarityFinding[] {
  const byId = new Map<string, StudentRecord>();
  for (const student of students ?? []) byId.set(String(student._id), student);

  return (pairs ?? []).map((pair) => ({
    similarityPercent: Math.round(pair.score * 100),
    // A name the lookup did not return must not remove the finding: the pair is
    // what a mentor needs to see, and a deleted account is still a pair.
    students: pair.studentIds.map((id) => {
      const student = byId.get(String(id));
      return {
        id: String(id),
        name: student?.username ?? 'Unknown student',
        college: student?.collegeName ?? null,
      };
    }),
    submissionIds: pair.submissionIds,
  }));
}

/**
 * How many flagged pairs each submission appears in (spec 2, reviewer list).
 *
 * A count, and nothing else. It is not a verdict, it is not a score, and no
 * other code path may read it: the ranked list sorts on the correctness tier
 * and the panel score, and neither this function's output nor its existence
 * reaches that ordering. A reviewer sees "this one shares work with two others"
 * and decides for themselves whether to read them.
 */
export function flagCountsBySubmission(findings: SimilarityFinding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const finding of findings ?? []) {
    for (const submissionId of finding.submissionIds ?? []) {
      const id = String(submissionId);
      if (!id) continue;
      counts[id] = (counts[id] ?? 0) + 1;
    }
  }
  return counts;
}
