/**
 * Database side of explain-your-code (spec 3).
 *
 * Every student-facing query is scoped to the calling student's own id: a
 * student can only ever open, read or answer their own round. The owner-facing
 * read is reached only after lib/scope `ownedProblemFilter` has established
 * ownership in the route.
 *
 * A round belongs to the code it was drawn from, by hash. The quiz's own score
 * is stored on the round and leaves it in no response (D-67).
 */

import { createHash } from 'node:crypto';

import { Types } from 'mongoose';

import ExplainSession from '@/models/explainSession';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import User from '@/models/user';
import { studentCanAccessProblem } from './challengeWorkspace';
import { stageExplainReady } from './stageGrading';
import { maxAttemptsFor } from './submissionAttempts';
import type { StageProblem } from './stageStore';
import {
  buildQuestions,
  scoreSession,
  studentSafeQuestions,
  EXPLAIN_ANSWER_MAX_CHARS,
  type ExplainAnswer,
  type ExplainQuestion,
} from './explainYourCode';

const DUPLICATE_KEY = 11000;

/** Only what the questions are drawn from. No test results, no scores. */
const SUBMISSION_FIELDS = 'code language submittedAt deepestStageIndex +stageProgress';

export interface StudentExplainRound {
  status: 'unavailable' | 'open' | 'answered';
  questions: Array<{ id: string; prompt: string; line: number }>;
  answers: Array<{ questionId: string; answer: string }>;
}

/**
 * The challenge, if this student may still reach it. Checked on every request
 * rather than inferred from the submission: a share unlock can be revoked and a
 * college can change after a student has submitted (AGENTS rule 3).
 */
/**
 * The fields a student-facing round reads off a problem it has access to. The
 * answer key stays out of it: hidden expected outputs and the reference
 * solution are `select: false` on the model and are never selected here.
 */
export interface StudentAccessibleProblem {
  _id: unknown;
  title?: string;
  description?: string;
  language?: string | null;
  testCases?: Array<{ input?: string; expectedOutput?: string; hidden?: boolean }>;
  aiRound?: { enabled?: boolean } | null;
  templateKind?: string | null;
  problemFormat?: string | null;
  promptInjection?: { enabled?: boolean } | null;
  hints?: { enabled?: boolean; tiers?: Array<{ tier: number; text: string }> } | null;
  timeLimit?: number | null;
  visibility?: 'open' | 'restricted';
  problemType?: 'company' | 'mentor_challenge';
  postedByRole?: 'mentor' | 'hiring_manager';
  shareCode?: string;
  postedBy?: unknown;
}

export async function problemForStudent(
  problemId: string,
  session: { userId: string; collegeId?: string; emailVerified?: boolean }
): Promise<StudentAccessibleProblem | null> {
  if (!Types.ObjectId.isValid(problemId)) return null;
  const problem = (await Problem.findById(problemId).lean()) as StudentAccessibleProblem | null;
  if (!problem) return null;
  const allowed = await studentCanAccessProblem(problem, session.userId, session.collegeId, session.emailVerified);
  return allowed ? problem : null;
}

const UNAVAILABLE: StudentExplainRound = { status: 'unavailable', questions: [], answers: [] };

function toObjectId(value: unknown): Types.ObjectId | string {
  const text = String(value);
  return Types.ObjectId.isValid(text) ? new Types.ObjectId(text) : text;
}

async function loadSession(problemId: unknown, studentId: string) {
  return ExplainSession.findOne({ problemId: toObjectId(problemId), studentId: toObjectId(studentId) })
    .select('+questions')
    .lean() as Promise<
    | {
        _id: unknown;
        codeHash?: string | null;
        submissionId?: unknown;
        questions?: ExplainQuestion[];
        answers?: Array<{ questionId: string; answer: string; score: number }>;
        score?: number | null;
        answeredAt?: Date | null;
        createdAt?: Date;
      }
    | null
  >;
}

interface RoundSubmission {
  _id: unknown;
  code?: string;
  language?: string;
  submittedAt?: Date | string | null;
  deepestStageIndex?: number;
  stageProgress?: Parameters<typeof stageExplainReady>[1];
}

async function loadSubmission(problemId: unknown, studentId: string) {
  return (await Submission.findOne({ problemId: toObjectId(problemId), studentId: toObjectId(studentId) })
    .select(SUBMISSION_FIELDS)
    .lean()) as unknown as RoundSubmission | null;
}

export function explainCodeHash(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

/**
 * Whether a stored round is about the code the submission holds now. A round from
 * before hashes counts only if nothing was submitted after it opened and its
 * questions are the ones this code produces: a regrade can put older code back
 * without moving `submittedAt` past the round.
 */
function roundIsCurrent(
  round: { codeHash?: string | null; createdAt?: Date; questions?: ExplainQuestion[] },
  submission: { code?: string; language?: string; submittedAt?: Date | string | null },
): boolean {
  if (!submission.code) return false;
  if (round.codeHash) return round.codeHash === explainCodeHash(submission.code);
  if (new Date(submission.submittedAt ?? 0) > new Date(round.createdAt ?? 0)) return false;
  const prompts = (questions: ExplainQuestion[]) => JSON.stringify(questions.map((question) => question.prompt));
  return prompts(buildQuestions(submission.code, String(submission.language ?? ''))) === prompts(round.questions ?? []);
}

function asRound(session: {
  questions?: ExplainQuestion[];
  answers?: Array<{ questionId: string; answer: string }>;
  answeredAt?: Date | null;
}): StudentExplainRound {
  return {
    status: session.answeredAt ? 'answered' : 'open',
    questions: studentSafeQuestions(session.questions ?? []),
    answers: (session.answers ?? []).map((entry) => ({ questionId: entry.questionId, answer: entry.answer })),
  };
}

/**
 * This student's round for this challenge, started from their own submitted
 * code on first ask. Returns `unavailable` when there is nothing to ask about:
 * no submission of theirs yet, or a program too small to carry a question.
 *
 * The questions are fixed for as long as the submitted code is. Once that code
 * changes the round is replaced, and anything the student had answered is moved
 * to `previous` rather than deleted.
 */
export async function openStudentRound(problemId: unknown, studentId: string): Promise<StudentExplainRound> {
  const [existing, submission] = await Promise.all([
    loadSession(problemId, studentId),
    loadSubmission(problemId, studentId),
  ]);
  if (existing && submission && roundIsCurrent(existing, submission)) return asRound(existing);
  if (!submission?.code) return UNAVAILABLE;
  if (submission.stageProgress?.length) {
    const problem = await Problem.findById(problemId).select('+stages').lean() as unknown as StageProblem | null;
    if (!problem || !stageExplainReady(problem, submission.stageProgress, maxAttemptsFor(problem))) return UNAVAILABLE;
  }

  const questions = buildQuestions(submission.code, String(submission.language ?? ''));
  if (questions.length === 0) return UNAVAILABLE;

  const fresh = {
    codeHash: explainCodeHash(submission.code),
    submissionId: submission._id,
    stageIndex: submission.deepestStageIndex ?? 0,
    questions,
  };
  const opened: StudentExplainRound = { status: 'open', questions: studentSafeQuestions(questions), answers: [] };

  if (existing) {
    const written = await ExplainSession.updateOne(
      { _id: existing._id, codeHash: existing.codeHash ?? null },
      {
        $set: { ...fresh, answers: [], score: null, answeredAt: null },
        ...(existing.answeredAt
          ? {
              $push: {
                previous: {
                  codeHash: existing.codeHash ?? null,
                  submissionId: existing.submissionId,
                  questions: existing.questions,
                  answers: existing.answers,
                  score: existing.score,
                  answeredAt: existing.answeredAt,
                },
              },
            }
          : {}),
      },
    );
    if (written.modifiedCount === 1) return opened;
    // Another request replaced it first; the stored one is the one in force.
    const winner = await loadSession(problemId, studentId);
    return winner ? asRound(winner) : UNAVAILABLE;
  }

  try {
    await ExplainSession.create({ problemId: toObjectId(problemId), studentId: toObjectId(studentId), ...fresh });
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
    // Two requests opened the round at once; the stored one is the one in force.
    const winner = await loadSession(problemId, studentId);
    if (winner) return asRound(winner);
    throw error;
  }

  return opened;
}

export type SubmitOutcome =
  | { ok: true; round: StudentExplainRound }
  | { ok: false; reason: 'unavailable' | 'already_answered' | 'code_changed' };

/**
 * Store this student's answers and score them, once. A second submission is
 * refused rather than re-scored: the round is a single sitting, and re-answering
 * after seeing a score would make it a quiz with unlimited retries.
 */
export async function submitStudentAnswers(
  problemId: unknown,
  studentId: string,
  answers: ExplainAnswer[]
): Promise<SubmitOutcome> {
  const [session, submission] = await Promise.all([
    loadSession(problemId, studentId),
    loadSubmission(problemId, studentId),
  ]);
  if (!session) return { ok: false, reason: 'unavailable' };
  if (!submission || !roundIsCurrent(session, submission)) return { ok: false, reason: 'code_changed' };
  if (session.answeredAt) return { ok: false, reason: 'already_answered' };

  const questions = session.questions ?? [];
  const trimmed: ExplainAnswer[] = (answers ?? []).map((entry) => ({
    questionId: String(entry.questionId),
    answer: String(entry.answer ?? '').slice(0, EXPLAIN_ANSWER_MAX_CHARS),
  }));
  const result = scoreSession(questions, trimmed);

  const byId = new Map(trimmed.map((entry) => [entry.questionId, entry.answer]));
  const stored = result.perQuestion.map((entry) => ({
    questionId: entry.questionId,
    answer: byId.get(entry.questionId) ?? '',
    score: entry.score,
  }));

  // Guarded on answeredAt, so two requests cannot both score the round.
  const written = await ExplainSession.updateOne(
    { _id: session._id, answeredAt: null, codeHash: session.codeHash ?? null },
    { $set: { answers: stored, score: result.score, answeredAt: new Date() } },
  );
  if (written.modifiedCount !== 1) return { ok: false, reason: 'already_answered' };

  return {
    ok: true,
    round: {
      status: 'answered',
      questions: studentSafeQuestions(questions),
      answers: stored.map((entry) => ({ questionId: entry.questionId, answer: entry.answer })),
    },
  };
}

export interface OwnerExplainRow {
  studentId: string;
  studentName: string;
  /** The student has submitted different code since they answered. */
  codeChanged: boolean;
  answers: Array<{ prompt: string; answer: string }>;
}

/**
 * Every answered round on this challenge, for its owner to read. The reviewer
 * sees the question and the student's own words. No score: see D-67. A student
 * whose new quiz is still unanswered is listed with their last answered one.
 */
export async function loadOwnerExplainRows(problem: { _id: unknown }): Promise<OwnerExplainRow[]> {
  type Answered = {
    codeHash?: string | null;
    createdAt?: Date;
    answeredAt?: Date | null;
    questions?: ExplainQuestion[];
    answers?: Array<{ questionId: string; answer: string }>;
  };
  const sessions = (await ExplainSession.find({
    problemId: problem._id,
    $or: [{ answeredAt: { $ne: null } }, { 'previous.0': { $exists: true } }],
  })
    .select('+questions +previous')
    .sort({ _id: -1 })
    .limit(500)
    .lean()) as unknown as Array<Answered & { studentId: unknown; previous?: Answered[] }>;
  if (sessions.length === 0) return [];

  const studentIds = sessions.map((session) => String(session.studentId)).filter((id) => Types.ObjectId.isValid(id));
  const students = (await User.find({ _id: { $in: studentIds } })
    .select('username')
    .lean()) as unknown as Array<{ _id: unknown; username?: string }>;
  const names = new Map(students.map((student) => [String(student._id), student.username ?? 'Unknown student']));
  const submissions = (await Submission.find({ problemId: problem._id, studentId: { $in: studentIds } })
    .select('studentId code language submittedAt')
    .lean()) as unknown as Array<{ studentId: unknown; code?: string; language?: string; submittedAt?: Date }>;
  const current = new Map(submissions.map((submission) => [String(submission.studentId), submission]));

  return sessions.map((session) => {
    const open = !session.answeredAt;
    const round: Answered = open ? session.previous?.at(-1) ?? {} : session;
    const prompts = new Map((round.questions ?? []).map((question) => [question.id, question.prompt]));
    return {
      studentId: String(session.studentId),
      studentName: names.get(String(session.studentId)) ?? 'Unknown student',
      codeChanged: open || !roundIsCurrent(round, current.get(String(session.studentId)) ?? {}),
      answers: (round.answers ?? []).map((entry) => ({
        prompt: prompts.get(entry.questionId) ?? entry.questionId,
        answer: entry.answer,
      })),
    };
  });
}
