/**
 * Database side of similarity flagging (spec 2).
 *
 * Every query is scoped to a challenge the caller owns — the route establishes
 * that through lib/scope `ownedProblemFilter` before calling anything here.
 * Nothing in this file writes: a similarity score never changes a submission,
 * a status or a score, because spec 2 says it never auto-rejects.
 */

import { Types } from 'mongoose';

import Submission from '@/models/submission';
import User from '@/models/user';
import { comparePairs, similarityOf, SIMILARITY_FLAG_THRESHOLD, type SimilarityCandidate } from './codeSimilarity';
import { MAX_COMPARED_SUBMISSIONS, namedFindings, type SimilarityFinding } from './similarityFindings';

/** Only what the comparison needs. No test results, no scores. */
const CANDIDATE_FIELDS = 'studentId code language';

export interface SimilarityReport {
  findings: SimilarityFinding[];
  comparedSubmissions: number;
  threshold: number;
  truncated: boolean;
}

/**
 * Every pair of students on this challenge whose work is similar enough to be
 * worth reading side by side, highest first.
 */
export async function loadSimilarityReport(problem: { _id: unknown }): Promise<SimilarityReport> {
  const rows = (await Submission.find({ problemId: problem._id, code: { $nin: [null, ''] } })
    .select(CANDIDATE_FIELDS)
    .limit(MAX_COMPARED_SUBMISSIONS + 1)
    .lean()) as unknown as Array<{ _id: unknown; studentId: unknown; code?: string; language?: string }>;

  const truncated = rows.length > MAX_COMPARED_SUBMISSIONS;
  const considered = truncated ? rows.slice(0, MAX_COMPARED_SUBMISSIONS) : rows;

  const candidates: SimilarityCandidate[] = considered.map((row) => ({
    submissionId: String(row._id),
    studentId: String(row.studentId),
    code: row.code ?? '',
    language: String(row.language ?? ''),
  }));

  const pairs = comparePairs(candidates);
  const studentIds = [...new Set(pairs.flatMap((pair) => pair.studentIds))]
    .filter((id) => Types.ObjectId.isValid(id));
  const students = studentIds.length
    ? ((await User.find({ _id: { $in: studentIds } }).select('username collegeName').lean()) as unknown as Array<{
        _id: unknown;
        username?: string;
        collegeName?: string;
      }>)
    : [];

  return {
    findings: namedFindings(pairs, students),
    comparedSubmissions: considered.length,
    threshold: SIMILARITY_FLAG_THRESHOLD,
    truncated,
  };
}

export interface SideBySide {
  similarityPercent: number;
  submissions: Array<{ id: string; studentName: string; language: string; code: string }>;
}

/**
 * The two programs, for the owner to read. Both are re-checked against the
 * challenge they are supposed to belong to, so a submission id from another
 * challenge cannot be read through this route.
 */
export async function loadSideBySide(
  problem: { _id: unknown },
  submissionIds: string[]
): Promise<SideBySide | null> {
  const ids = [...new Set(submissionIds.map(String))];
  if (ids.length !== 2 || ids.some((id) => !Types.ObjectId.isValid(id))) return null;

  const rows = (await Submission.find({ _id: { $in: ids }, problemId: problem._id })
    .select(CANDIDATE_FIELDS)
    .populate('studentId', 'username')
    .lean()) as unknown as Array<{ _id: unknown; studentId?: { _id?: unknown; username?: string }; code?: string; language?: string }>;
  if (rows.length !== 2) return null;

  const [left, right] = rows;
  const sameLanguage = String(left.language ?? '') === String(right.language ?? '');

  return {
    // Recomputed rather than trusted from the client: a percentage the caller
    // sent would be a number this route repeats back as if it had checked it.
    similarityPercent: sameLanguage
      ? Math.round(similarityOf(left.code ?? '', right.code ?? '', String(left.language ?? '')) * 100)
      : 0,
    submissions: rows.map((row) => ({
      id: String(row._id),
      studentName: row.studentId?.username ?? 'Unknown student',
      language: String(row.language ?? ''),
      code: row.code ?? '',
    })),
  };
}
