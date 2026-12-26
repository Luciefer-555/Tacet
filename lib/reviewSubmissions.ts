import { Types } from 'mongoose';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import type DbSubmission from '@/models/dbSubmission';
import User from '@/models/user';
import { ownedProblemFilter } from '@/lib/scope';
import type { AccessUser } from '@/lib/access';
import { assignRanks, attemptsUsed } from '@/lib/submissionAttempts';
import { correctnessTierStage, RANKED_LIST_SORT } from '@/lib/correctnessTier';
import type { RankedExportRow } from '@/lib/rankedExport';
import { REVIEW_ROW_FIELDS } from '@/lib/reviewPaging';
import { blindExportRow, blindReviewRow, blindStudentFields, isShortlisted } from '@/lib/blindReview';
import { companyJudgeView } from '@/lib/pacman/judgeViews';
import { storedJudge } from '@/lib/pacmanJudgeStore';
import { companyTranscriptView } from '@/lib/pacman/transcript';
import { transcriptForStudent } from '@/lib/pacmanTranscriptStore';
import { integrityByStudent } from '@/lib/integrityStore';
import { loadQuizNote, type StudentAccessibleProblem } from '@/lib/explainStore';
import { ownerQuestions } from '@/lib/answerChallenge';
import { answerKindOf } from '@/lib/problemTemplates';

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

/**
 * Load the identity of shortlisted candidates only.
 *
 * A company's reviewer query selects no identifying field at all
 * (`blindStudentFields`), so an unshortlisted student's name is never read out
 * of the database — not stripped afterwards, never loaded. That leaves the
 * shortlisted ones, whose identity the company is entitled to, and this is the
 * one query that fetches them: one round trip for the page, not one per row.
 */
export async function attachShortlistedIdentities(
  rows: Array<Record<string, unknown>>,
  viewerRole?: string,
): Promise<Array<Record<string, unknown>>> {
  // A sighted viewer already has the fields from the populate.
  if (blindStudentFields(viewerRole) !== '_id') return rows;

  const wanted = rows
    .filter((row) => isShortlisted(row))
    .map((row) => {
      const student = row.studentId as { _id?: unknown } | null | undefined;
      const id = student && typeof student === 'object' ? student._id : student;
      return id ? String(id) : null;
    })
    .filter((id): id is string => Boolean(id));

  if (wanted.length === 0) return rows;

  const students = await User.find({ _id: { $in: wanted } })
    .select('username email collegeName')
    .lean();
  const byId = new Map(students.map((student) => [String(student._id), student]));

  return rows.map((row) => {
    if (!isShortlisted(row)) return row;
    const student = row.studentId as { _id?: unknown } | null | undefined;
    const id = student && typeof student === 'object' ? student._id : student;
    const found = id ? byId.get(String(id)) : undefined;
    return found ? { ...row, studentId: found } : row;
  });
}

/** The problem if this reviewer owns it (lib/scope ownedProblemFilter), else null. */
export async function findOwnedProblem(user: Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>, problemId: string) {
  const ownerScope = ownedProblemFilter(user);
  if (!ownerScope || !Types.ObjectId.isValid(problemId)) return null;
  return Problem.findOne({ _id: problemId, ...ownerScope }).select('_id problemFormat templateKind dbType aiRound').lean() as unknown as Promise<StudentAccessibleProblem | null>;
}

/**
 * One page of the ranked list: row fields only, ranks continuing across pages.
 *
 * Blind for a company until it shortlists a candidate (lib/blindReview). The
 * identifying fields are not merely stripped on the way out — a company's query
 * never selects them, so there is nothing for a later caller to forget.
 */
export async function listProblemSubmissions(
  problem: { _id: unknown; problemFormat?: string; templateKind?: string },
  page: number,
  pageSize: number,
  viewerRole?: string,
) {
  const filter = { problemId: problem._id };
  const skip = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    rankedPage(filter, `${REVIEW_ROW_FIELDS} shortlistedAt`, skip, pageSize, blindStudentFields(viewerRole)),
    Submission.countDocuments(filter),
  ]);
  const ranked: Array<Record<string, unknown>> = assignRanks(
    rows as Array<Record<string, unknown>>,
    problem.problemFormat === 'coding',
    skip,
  );
  const withIdentities = await attachShortlistedIdentities(ranked, viewerRole);
  // Written answers are never ranked, so they are numbered in the order they came.
  const numbered = answerKindOf(problem) === 'written';
  return {
    submissions: withIdentities.map((row, index) => blindReviewRow(row, { viewerRole, candidateNumber: numbered ? skip + index + 1 : undefined })),
    answerKind: answerKindOf(problem),
    page,
    pageSize,
    total,
    hasMore: skip + rows.length < total,
  };
}

/**
 * Full detail of one submission on an owned problem: code, per-test results,
 * attempts. Blind for a company until it shortlists this candidate.
 */
export async function getProblemSubmission(problem: StudentAccessibleProblem, submissionId: string, viewerRole?: string) {
  if (!Types.ObjectId.isValid(submissionId)) return null;
  const row = await Submission.findOne({ _id: submissionId, problemId: problem._id })
    .select('_id studentId code language content answers fileUrl fileType testResults correctnessScore correctnessTier stagesCompleted status rankingStatus submittedAt attempts shortlistedAt answerKind +advisoryNote')
    .populate('studentId', blindStudentFields(viewerRole))
    .lean();
  if (!row) return null;
  const [withIdentity] = await attachShortlistedIdentities([row as Record<string, unknown>], viewerRole);
  const blinded = blindReviewRow(withIdentity, { viewerRole });

  // The debate band, if this candidate has played a round. One lookup for one
  // submission: attaching this to the list view instead would be a query per
  // row, which is the thing AGENTS.md's performance rule forbids. The student's
  // id is read from the row before blinding and is not passed on.
  // A blinded row has no student id to look up, and asking the database for
  // one anyway casts "undefined" to an ObjectId and throws. No id means no
  // band, which is the right answer for a candidate nobody has shortlisted.
  const studentId = studentIdOf(row as Record<string, unknown>);
  // One pair of lookups for one submission. The transcript is the scrubbed
  // company view: a candidate who opened with their own name and college put
  // that into the text themselves, and no blind rule on the row around it
  // would take it out.
  const [judged, transcript, signals, quiz] = studentId
    ? await Promise.all([
        storedJudge(studentId), transcriptForStudent(studentId), integrityByStudent(problem._id, [studentId]),
        loadQuizNote(problem, studentId, row as unknown as Parameters<typeof loadQuizNote>[2]),
      ])
    : [null, null, null, null];
  const pacmanJudge = judged
    ? companyJudgeView(judged, { viewerRole, rank: null })
    : null;
  const pacmanTranscript = transcript
    ? companyTranscriptView(transcript, { viewerRole, rank: null })
    : null;

  // The stored name of an older file holds the student's id, so a reviewer opens it by submission (lib/uploadedAnswers).
  const fileUrl = (row as { fileUrl?: string | null }).fileUrl ? `/uploads/answers/${submissionId}` : null;
  // Counts and times only, and only here: the ranked list and the export never carry them.
  // The owner reads an answer sheet against their own marks.
  const questions = answerKindOf(problem as { templateKind?: string }) === 'multiple_choice' ? await ownerQuestions(problem._id) : undefined;
  return { ...blinded, ...(questions ? { questions } : {}), fileUrl, pacmanJudge, pacmanTranscript, integrity: signals?.get(studentId) ?? null, quiz };
}

/**
 * The student's own id from a populated row, as a string. Used only to look up
 * their debate round and never returned: the row a company receives is the
 * blinded one.
 */
function studentIdOf(row: Record<string, unknown>): string {
  const student = row.studentId as { _id?: unknown } | string | null | undefined;
  if (!student) return '';
  if (typeof student === 'string') return /^[0-9a-f]{24}$/i.test(student) ? student : '';
  const id = (student as { _id?: unknown })._id;
  if (!id) return '';
  const text = String(id);
  // Only a real object id goes to the database. Anything else is a row whose
  // identity was stripped, and a cast error there would be a 500 on a page
  // that has nothing to do with debate rounds.
  return /^[0-9a-f]{24}$/i.test(text) ? text : '';
}

/**
 * Shortlist a candidate on an owned problem, or take them off it.
 *
 * Shortlisting is what reveals the student to the company; removing it hides
 * them again on the next request, because every reviewer response is built
 * from `shortlistedAt` rather than from anything cached. Returns null when the
 * submission is not on this problem, so the route answers its generic 404.
 * `model` is DbSubmission for a SQL or MongoDB challenge.
 */
export async function setSubmissionShortlisted(
  problem: { _id: unknown },
  submissionId: string,
  reviewerId: string,
  shortlisted: boolean,
  model: typeof Submission | typeof DbSubmission = Submission,
): Promise<{ id: string; shortlisted: boolean; shortlistedAt: Date | null } | null> {
  if (!Types.ObjectId.isValid(submissionId)) return null;

  const update = shortlisted
    ? { $set: { shortlistedAt: new Date(), shortlistedBy: new Types.ObjectId(reviewerId) } }
    : { $set: { shortlistedAt: null, shortlistedBy: null } };

  // Both models have the same shortlist fields; narrow to one type for the call.
  const row = await (model as typeof Submission).findOneAndUpdate(
    { _id: submissionId, problemId: problem._id },
    update,
    { new: true },
  ).select('_id shortlistedAt').lean() as { _id: unknown; shortlistedAt: Date | null } | null;

  if (!row) return null;
  return { id: String(row._id), shortlisted: row.shortlistedAt !== null, shortlistedAt: row.shortlistedAt };
}

/** Most rows one export returns (a pilot cohort is far smaller). */
export const MAX_EXPORT_ROWS = 5000;

/**
 * The full ranked list for a CSV export: rank, name, contact, pass %, attempts used,
 * AI score, flags and last submission time. Selects no code or test results.
 */
export async function exportRankedRows(
  problem: { _id: unknown; problemFormat?: string; templateKind?: string },
  viewerRole?: string,
): Promise<RankedExportRow[]> {
  const rows = await rankedPage(
    { problemId: problem._id },
    'studentId correctnessScore correctnessTier aiScore aiFlags status submittedAt shortlistedAt attempts.createdAt stagesCompleted deepestStageIndex stageTiers',
    0,
    MAX_EXPORT_ROWS,
    blindStudentFields(viewerRole) === '_id' ? '_id' : 'username email',
  ) as any[];
  const ranked = await attachShortlistedIdentities(
    assignRanks(rows, problem.problemFormat === 'coding') as Array<Record<string, unknown>>,
    viewerRole,
  );
  const numbered = answerKindOf(problem) === 'written';
  return ranked.map((row: any, index) => {
    const times = (Array.isArray(row.attempts) && row.attempts.length ? row.attempts.map((attempt: any) => attempt.createdAt) : [row.submittedAt])
      .filter(Boolean)
      .map((value: Date | string) => new Date(value).getTime());
    return blindExportRow({
      stagesCompleted: row.stagesCompleted ?? 0,
      furthestStage: (row.deepestStageIndex ?? 0) + 1,
      stageTiers: row.stageTiers,
      rank: row.rank,
      name: row.studentId?.username ?? '',
      contact: row.studentId?.email ?? '',
      passPercent: typeof row.correctnessScore === 'number' ? Math.round(row.correctnessScore * 100) : null,
      attemptsUsed: attemptsUsed(row),
      aiScore: typeof row.aiScore === 'number' ? row.aiScore : null,
      flags: Array.isArray(row.aiFlags) ? row.aiFlags : [],
      lastSubmittedAt: times.length ? new Date(Math.max(...times)) : null,
    }, { viewerRole, shortlisted: isShortlisted(row), candidateNumber: numbered ? index + 1 : undefined });
  });
}
