/**
 * Database side of explain-your-code (spec 3).
 *
 * Every student-facing query is scoped to the calling student's own id: a
 * student can only ever open, read or answer their own round. The owner-facing
 * read is reached only after lib/scope `ownedProblemFilter` has established
 * ownership in the route.
 */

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
const SUBMISSION_FIELDS = 'code language correctnessScore deepestStageIndex +stageProgress';

export interface StudentExplainRound {
  status: 'unavailable' | 'open' | 'answered';
  questions: Array<{ id: string; prompt: string; line: number }>;
  answers: Array<{ questionId: string; answer: string }>;
  score: number | null;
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

const UNAVAILABLE: StudentExplainRound = { status: 'unavailable', questions: [], answers: [], score: null };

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
        questions?: ExplainQuestion[];
        answers?: Array<{ questionId: string; answer: string; score: number }>;
        score?: number | null;
        answeredAt?: Date | null;
      }
    | null
  >;
}

function asRound(session: {
  questions?: ExplainQuestion[];
  answers?: Array<{ questionId: string; answer: string }>;
  score?: number | null;
  answeredAt?: Date | null;
}): StudentExplainRound {
  return {
    status: session.answeredAt ? 'answered' : 'open',
    questions: studentSafeQuestions(session.questions ?? []),
    answers: (session.answers ?? []).map((entry) => ({ questionId: entry.questionId, answer: entry.answer })),
    score: typeof session.score === 'number' ? session.score : null,
  };
}

/**
 * This student's round for this challenge, started from their own submitted
 * code on first ask. Returns `unavailable` when there is nothing to ask about:
 * no submission of theirs yet, or a program too small to carry a question.
 *
 * The questions are fixed once started. They are drawn from the code that was
 * submitted when the round opened, so resubmitting afterwards does not hand the
 * student a fresh set of questions to pick from.
 */
export async function openStudentRound(problemId: unknown, studentId: string): Promise<StudentExplainRound> {
  const existing = await loadSession(problemId, studentId);
  if (existing) return asRound(existing);

  const submission = (await Submission.findOne({
    problemId: toObjectId(problemId),
    studentId: toObjectId(studentId),
  })
    .select(SUBMISSION_FIELDS)
    .lean()) as { _id: unknown; code?: string; language?: string; deepestStageIndex?: number; stageProgress?: Parameters<typeof stageExplainReady>[1] } | null;
  if (!submission?.code) return UNAVAILABLE;
  if (submission.stageProgress?.length) {
    const problem = await Problem.findById(problemId).select('+stages').lean() as unknown as StageProblem | null;
    if (!problem || !stageExplainReady(problem, submission.stageProgress, maxAttemptsFor(problem))) return UNAVAILABLE;
  }

  const questions = buildQuestions(submission.code, String(submission.language ?? ''));
  if (questions.length === 0) return UNAVAILABLE;

  try {
    await ExplainSession.create({
      problemId: toObjectId(problemId),
      studentId: toObjectId(studentId),
      submissionId: submission._id,
      stageIndex: submission.deepestStageIndex ?? 0,
      questions,
    });
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
    // Two requests opened the round at once; the stored one is the one in force.
    const winner = await loadSession(problemId, studentId);
    if (winner) return asRound(winner);
    throw error;
  }

  return { status: 'open', questions: studentSafeQuestions(questions), answers: [], score: null };
}

export type SubmitOutcome =
  | { ok: true; round: StudentExplainRound }
  | { ok: false; reason: 'unavailable' | 'already_answered' };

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
  const session = await loadSession(problemId, studentId);
  if (!session) return { ok: false, reason: 'unavailable' };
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
    { _id: session._id, answeredAt: null },
    { $set: { answers: stored, score: result.score, answeredAt: new Date() } },
  );
  if (written.modifiedCount !== 1) return { ok: false, reason: 'already_answered' };

  // Mirrored onto the submission so the ranked list and the CSV export can show
  // it without a second query per row. Never used to change a correctness score.
  await Submission.updateOne(
    { problemId: toObjectId(problemId), studentId: toObjectId(studentId) },
    { $set: { explainScore: result.score } },
  );

  return {
    ok: true,
    round: {
      status: 'answered',
      questions: studentSafeQuestions(questions),
      answers: stored.map((entry) => ({ questionId: entry.questionId, answer: entry.answer })),
      score: result.score,
    },
  };
}

export interface OwnerExplainRow {
  studentId: string;
  studentName: string;
  score: number | null;
  answers: Array<{ prompt: string; answer: string; score: number }>;
}

/**
 * Every answered round on this challenge, for its owner to read. The reviewer
 * sees the question and the student's own words — that is the point of the
 * feature; the automatic score is only a hint about which to read first.
 */
export async function loadOwnerExplainRows(problem: { _id: unknown }): Promise<OwnerExplainRow[]> {
  const sessions = (await ExplainSession.find({ problemId: problem._id, answeredAt: { $ne: null } })
    .select('+questions')
    .sort({ score: -1 })
    .limit(500)
    .lean()) as unknown as Array<{
    studentId: unknown;
    questions?: ExplainQuestion[];
    answers?: Array<{ questionId: string; answer: string; score: number }>;
    score?: number | null;
  }>;
  if (sessions.length === 0) return [];

  const studentIds = sessions.map((session) => String(session.studentId)).filter((id) => Types.ObjectId.isValid(id));
  const students = (await User.find({ _id: { $in: studentIds } })
    .select('username')
    .lean()) as unknown as Array<{ _id: unknown; username?: string }>;
  const names = new Map(students.map((student) => [String(student._id), student.username ?? 'Unknown student']));

  return sessions.map((session) => {
    const prompts = new Map((session.questions ?? []).map((question) => [question.id, question.prompt]));
    return {
      studentId: String(session.studentId),
      studentName: names.get(String(session.studentId)) ?? 'Unknown student',
      score: typeof session.score === 'number' ? session.score : null,
      answers: (session.answers ?? []).map((entry) => ({
        prompt: prompts.get(entry.questionId) ?? entry.questionId,
        answer: entry.answer,
        score: entry.score,
      })),
    };
  });
}
