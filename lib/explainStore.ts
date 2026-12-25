/**
 * Database side of the quiz a student takes on their own submitted code (D-69).
 *
 * Every student-facing query is scoped to the calling student's own id: a
 * student can only ever open, read or answer their own round. The company's
 * note is loaded only after lib/scope has established that the caller owns the
 * challenge (lib/reviewSubmissions).
 *
 * A round belongs to the code it was drawn from, by hash. Nothing here writes
 * to a submission, and nothing here is read by ranking: the quiz cannot change
 * a score, a band or a rank.
 */

import { createHash } from 'node:crypto';

import { Types } from 'mongoose';

import ExplainSession from '@/models/explainSession';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import { aiRoundActive } from './aiRound';
import { studentCanAccessProblem } from './challengeWorkspace';
import { acquireRunnerSlot } from './executionSlots';
import { gatherEvidence, quizCases, type Dropped } from './quiz/evidence';
import {
  checkExplanation, consistencyFlags, explanationInjection, findClaims, groundedClaims, rateExplanation,
  type ClaimCheck, type ConsistencyFlag, type Rating,
} from './quiz/explanation';
import { chooseQuestions, fewerQuestionsNotice, studentQuestions, type Claim, type QuizQuestion, type StudentQuestion } from './quiz/questions';
import { readClaims, type Reading } from './quiz/reader';
import { rankingFinished } from './rankingResultPolicy';
import { RunnerError, runTests, type RunResult, type RunTestsRequest } from './runner/index';
import { stageExplainReady } from './stageGrading';
import { loadStudentStageProblem, type StageProblem } from './stageStore';
import { maxAttemptsFor } from './submissionAttempts';
import { loadStudentVariantProblem, type StudentVariantProblem } from './variantInstanceStore';

const DUPLICATE_KEY = 11000;

/** What the quiz is built from, and what says whether grading and ranking are over. */
const SUBMISSION_FIELDS = 'code language status rankingStatus correctnessScore stagesCompleted deepestStageIndex +stageProgress';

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
  gradingMode?: 'stdin_stdout' | 'function_signature';
  functionTestCases?: Array<{ inputs?: Record<string, unknown>; expectedOutput?: unknown; hidden?: boolean }>;
  functionName?: string;
  parameters?: Array<{ name: string; type: string }>;
  returnType?: string;
  visibility?: 'open' | 'restricted';
  problemType?: 'company' | 'mentor_challenge';
  postedByRole?: 'mentor' | 'hiring_manager';
  shareCode?: string;
  postedBy?: unknown;
}

/**
 * The challenge, if this student may still reach it. Checked on every request
 * rather than inferred from the submission: a share unlock can be revoked and a
 * college can change after a student has submitted (AGENTS rule 3).
 */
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

function toObjectId(value: unknown): Types.ObjectId | string {
  const text = String(value);
  return Types.ObjectId.isValid(text) ? new Types.ObjectId(text) : text;
}

export function explainCodeHash(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

interface QuizAnswer {
  questionId: string;
  optionId: string;
}

/** What is stored for the company. Never sent to the student. */
interface StoredNote {
  rating: Rating;
  checks: ClaimCheck[];
  injection: string[];
  dropped: Dropped[];
  flags: ConsistencyFlag[];
}

interface StoredRound {
  _id?: unknown;
  submissionId?: unknown;
  codeHash?: string | null;
  explanation?: string | null;
  explainedAt?: Date | null;
  questions?: QuizQuestion[];
  answers?: Array<{ questionId: string; optionId?: string; answer?: string }>;
  answeredAt?: Date | null;
  note?: StoredNote | null;
  previous?: StoredRound[];
}

interface QuizSubmission {
  _id: unknown;
  code?: string | null;
  language?: string | null;
  status?: string | null;
  rankingStatus?: string | null;
  correctnessScore?: number | null;
  stagesCompleted?: number | null;
  deepestStageIndex?: number;
  stageProgress?: Parameters<typeof stageExplainReady>[1];
}

async function loadRound(problemId: unknown, studentId: string, fields = '+questions +note'): Promise<StoredRound | null> {
  return ExplainSession.findOne({ problemId: toObjectId(problemId), studentId: toObjectId(studentId) })
    .select(fields)
    .lean() as unknown as Promise<StoredRound | null>;
}

async function loadSubmission(problemId: unknown, studentId: string): Promise<QuizSubmission | null> {
  return Submission.findOne({ problemId: toObjectId(problemId), studentId: toObjectId(studentId) })
    .select(SUBMISSION_FIELDS)
    .lean() as unknown as Promise<QuizSubmission | null>;
}

/** A round counts only for the code it was built from. One from the old quiz (no explanation) never does. */
const isCurrent = (round: StoredRound | null, submission: { code?: string | null }): round is StoredRound =>
  Boolean(round?.explainedAt && submission.code && round.codeHash === explainCodeHash(submission.code));

/** Only coding work the student has submitted can carry a quiz. */
function quizSubject(problem: StudentAccessibleProblem, submission: QuizSubmission | null) {
  return problem.problemFormat === 'coding' && submission?.code && submission.language
    ? { ...submission, code: submission.code, language: submission.language }
    : null;
}

/** Whether grading and ranking are over for this submission, and any later stages are finished with. */
async function quizOpen(problem: StudentAccessibleProblem, submission: QuizSubmission): Promise<boolean> {
  if (!rankingFinished(submission)) return false;
  if (!submission.stageProgress?.length) return true;
  const staged = await Problem.findById(problem._id).select('+stages').lean() as unknown as StageProblem | null;
  return Boolean(staged && stageExplainReady(staged, submission.stageProgress, maxAttemptsFor(staged)));
}

// ---------------------------------------------------------------- the student's side

export interface StudentQuiz {
  /** none: nothing to ask about. waiting: not ranked yet. */
  state: 'none' | 'waiting' | 'explain' | 'questions' | 'done';
  /** The submission counts as complete only once this is done. */
  required: boolean;
  complete: boolean;
  code: string;
  language: string;
  codeHash: string;
  explanation: string;
  questions: StudentQuestion[];
  answers: QuizAnswer[];
}

function studentView(
  problem: StudentAccessibleProblem,
  submission: { code: string; language: string } | null,
  state: StudentQuiz['state'],
  round: StoredRound | null = null,
): StudentQuiz {
  const required = aiRoundActive(problem);
  return {
    state,
    required,
    complete: state === 'done' || !required,
    code: submission?.code ?? '',
    language: submission?.language ?? '',
    codeHash: submission ? explainCodeHash(submission.code) : '',
    explanation: round?.explanation ?? '',
    questions: studentQuestions(round?.questions ?? []),
    answers: (round?.answers ?? []).map(({ questionId, optionId }) => ({ questionId, optionId: optionId ?? '' })),
  };
}

/** Where this student is in the quiz on this challenge. Never writes, never runs code. */
export async function readStudentQuiz(problem: StudentAccessibleProblem, studentId: string): Promise<StudentQuiz> {
  const [round, stored] = await Promise.all([loadRound(problem._id, studentId, '+questions'), loadSubmission(problem._id, studentId)]);
  const submission = quizSubject(problem, stored);
  if (!submission) return studentView(problem, null, 'none');
  if (isCurrent(round, submission)) return studentView(problem, submission, round.answeredAt ? 'done' : 'questions', round);
  return studentView(problem, submission, await quizOpen(problem, submission) ? 'explain' : 'waiting');
}

type Refusal = 'not_open' | 'code_changed' | 'already_explained' | 'already_answered' | 'invalid_answer';
export type QuizOutcome = { ok: true; quiz: StudentQuiz } | { ok: false; reason: Refusal };

/** Every run for one quiz, under one of the shared runner slots that Run and Submit use. */
async function runInSlot(request: RunTestsRequest): Promise<RunResult[]> {
  const release = await acquireRunnerSlot();
  if (!release) throw new RunnerError('busy');
  try {
    return await runTests(request);
  } finally {
    await release();
  }
}

/** The same statement said twice is one statement. */
function distinctClaims(claims: Claim[]): Claim[] {
  const seen = new Set<string>();
  return claims.filter((claim) => {
    const key = JSON.stringify(claim.kind === 'other' ? [claim.quote] : [claim.kind, claim.name, claim.value]);
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/**
 * Store the student's explanation as written, run their code, and ask what the
 * runs proved. Once per version of the code. Throws RunnerError when the runner
 * fails: nothing has been stored then, so the student can send it again.
 */
export async function explainSolution({ problem, student, codeHash, explanation, run = runInSlot, read = readClaims }: {
  problem: StudentAccessibleProblem;
  student: { userId: string; collegeId?: string; emailVerified?: boolean };
  codeHash: string;
  explanation: string;
  run?: (request: RunTestsRequest) => Promise<RunResult[]>;
  read?: (input: { code: string; language: string; explanation: string }) => Promise<Reading>;
}): Promise<QuizOutcome> {
  const [existing, stored] = await Promise.all([
    loadRound(problem._id, student.userId, '+questions +note'),
    loadSubmission(problem._id, student.userId),
  ]);
  const submission = quizSubject(problem, stored);
  if (!submission) return { ok: false, reason: 'not_open' };
  const { code, language } = submission;
  if (codeHash !== explainCodeHash(code)) return { ok: false, reason: 'code_changed' };
  if (isCurrent(existing, submission)) return { ok: false, reason: 'already_explained' };
  if (!await quizOpen(problem, submission)) return { ok: false, reason: 'not_open' };

  // The student's own stage and their own numbers, as Run and Submit see them.
  const staged = submission.stageProgress?.length
    ? await loadStudentStageProblem(problem, student, submission.deepestStageIndex ?? 0)
    : problem;
  const own = await loadStudentVariantProblem(staged as StudentVariantProblem, student.userId);

  const tripped = explanationInjection(explanation);
  const withheld: Reading = { claims: [], read: 'withheld', injectionReason: null };
  const [evidence, reading] = await Promise.all([
    gatherEvidence({ language, code, cases: quizCases(own, code), run }),
    tripped.length > 0 ? withheld : read({ code, language, explanation }),
  ]);
  const claims = distinctClaims([...groundedClaims(reading.claims, explanation), ...findClaims(explanation, evidence.facts)]);
  const checks = checkExplanation(explanation, claims, evidence.facts);
  const { questions, dropped } = chooseQuestions({ evidence, explanation, claims, seed: `${student.userId}:${codeHash}` });

  const now = new Date();
  const note: StoredNote = {
    rating: rateExplanation({ explanation, checks, facts: evidence.facts, read: reading.read }),
    checks,
    injection: reading.injectionReason ? [...tripped, reading.injectionReason] : tripped,
    dropped,
    flags: [],
  };
  const fresh = {
    codeHash, submissionId: submission._id, explanation, explainedAt: now, questions, answers: [], note,
    // With nothing proven there is nothing to answer, so the round is over.
    answeredAt: questions.length === 0 ? now : null,
  };
  if (!await replaceRound(problem._id, student.userId, existing, fresh)) return { ok: false, reason: 'already_explained' };
  return { ok: true, quiz: studentView(problem, submission, fresh.answeredAt ? 'done' : 'questions', fresh) };
}

/** Put `fresh` in place of what was read, keeping the old round. False when another request got there first. */
async function replaceRound(problemId: unknown, studentId: string, existing: StoredRound | null, fresh: StoredRound): Promise<boolean> {
  if (!existing) {
    try {
      await ExplainSession.create({ problemId: toObjectId(problemId), studentId: toObjectId(studentId), ...fresh });
      return true;
    } catch (error) {
      if ((error as { code?: number })?.code === DUPLICATE_KEY) return false;
      throw error;
    }
  }
  const { codeHash = null, submissionId, explanation = null, explainedAt = null, questions = [], answers = [], answeredAt = null, note = null } = existing;
  const written = await ExplainSession.updateOne(
    { _id: existing._id, codeHash, explainedAt, answeredAt },
    {
      $set: fresh,
      ...(explainedAt || answeredAt
        ? { $push: { previous: { codeHash, submissionId, explanation, explainedAt, questions, answers, answeredAt, note } } }
        : {}),
    },
  );
  return written.modifiedCount === 1;
}

/** Store this student's choices, once. Right and wrong are worked out on the server and not sent back. */
export async function answerQuiz({ problem, studentId, codeHash, answers }: {
  problem: StudentAccessibleProblem;
  studentId: string;
  codeHash: string;
  answers: QuizAnswer[];
}): Promise<QuizOutcome> {
  const [round, stored] = await Promise.all([loadRound(problem._id, studentId), loadSubmission(problem._id, studentId)]);
  const submission = quizSubject(problem, stored);
  if (!submission) return { ok: false, reason: 'not_open' };
  if (codeHash !== explainCodeHash(submission.code)) return { ok: false, reason: 'code_changed' };
  if (!isCurrent(round, submission)) return { ok: false, reason: 'not_open' };
  if (round.answeredAt) return { ok: false, reason: 'already_answered' };

  const questions = round.questions ?? [];
  const chosen = new Map(answers.map((answer) => [answer.questionId, answer.optionId]));
  const known = [...chosen].every(([questionId, optionId]) =>
    questions.some((question) => question.id === questionId && question.options.some((option) => option.id === optionId)));
  if (!known) return { ok: false, reason: 'invalid_answer' };

  const kept = [...chosen].map(([questionId, optionId]) => ({ questionId, optionId }));
  const done = { answers: kept, answeredAt: new Date() };
  // Guarded on answeredAt, so two requests cannot both answer the round.
  const written = await ExplainSession.updateOne(
    { _id: round._id, codeHash, answeredAt: null },
    { $set: { ...done, note: { ...round.note, flags: consistencyFlags(questions, kept) } } },
  );
  if (written.modifiedCount !== 1) return { ok: false, reason: 'already_answered' };
  return { ok: true, quiz: studentView(problem, submission, 'done', { ...round, ...done }) };
}

// ---------------------------------------------------------------- the company's side

export interface QuizNote {
  required: boolean;
  complete: boolean;
  /** Ranking is not finished, so the student cannot take the quiz yet. */
  waiting: boolean;
  /** The round shown is about code the student has since replaced. */
  codeChanged: boolean;
  /** Exactly as the student wrote it. */
  explanation: string | null;
  rating: Rating;
  checks: ClaimCheck[];
  injection: string[];
  asked: number;
  /** Said when fewer than five could be asked of this code. */
  fewer: string | null;
  dropped: Dropped[];
  questions: Array<{
    prompt: string; input: string | null; about: QuizQuestion['about'];
    /** Null when left blank, which is not a wrong answer. */
    answered: string | null; correct: boolean | null; proven: string; proof: string;
  }>;
  /** False until the student has sent their choices. */
  answered: boolean;
  flags: Array<{ prompt: string; said: string; answered: string }>;
  /** Free-text answers to the quiz before D-69. Never graded. */
  written: Array<{ prompt: string; answer: string }>;
}

/**
 * The note on one submission, for the owner of the challenge. For information:
 * no total, no grade, and nothing in it is used by ranking.
 */
export async function loadQuizNote(problem: StudentAccessibleProblem, studentId: string, submission: QuizSubmission): Promise<QuizNote | null> {
  if (!quizSubject(problem, submission)) return null;
  const session = await loadRound(problem._id, studentId, '+questions +note +previous');
  const current = isCurrent(session, submission) ? session : null;
  const round = current ?? (session?.explainedAt || session?.answeredAt ? session : session?.previous?.at(-1)) ?? null;
  const required = aiRoundActive(problem);

  const old = Boolean(round && !round.explainedAt);
  const questions = old ? [] : round?.questions ?? [];
  const chosen = new Map((round?.answers ?? []).map((answer) => [answer.questionId, answer.optionId]));
  const prompts = new Map((round?.questions ?? []).map((question) => [question.id, question.prompt]));
  return {
    required,
    complete: !required || Boolean(current?.answeredAt),
    waiting: !current && !rankingFinished(submission),
    codeChanged: Boolean(round && round.codeHash !== explainCodeHash(submission.code ?? '')),
    explanation: round?.explanation ?? null,
    rating: round?.note?.rating ?? rateExplanation({ explanation: '', checks: [], facts: [], read: 'unavailable' }),
    checks: round?.note?.checks ?? [],
    injection: round?.note?.injection ?? [],
    asked: questions.length,
    // A round from before D-69 asked written questions, and none was held back.
    fewer: round?.explainedAt ? fewerQuestionsNotice(questions.length) : null,
    dropped: round?.note?.dropped ?? [],
    questions: questions.map((question) => {
      const text = (id: string | undefined) => question.options.find((option) => option.id === id)?.text ?? null;
      const optionId = chosen.get(question.id);
      return {
        prompt: question.prompt, input: question.input, about: question.about,
        answered: text(optionId), correct: optionId ? optionId === question.key : null,
        proven: text(question.key) ?? '', proof: question.proof,
      };
    }),
    answered: Boolean(round?.answeredAt),
    flags: (round?.note?.flags ?? []).map(({ questionId, said, answered }) => ({ prompt: prompts.get(questionId) ?? '', said, answered })),
    written: old ? (round?.answers ?? []).map((entry) => ({ prompt: prompts.get(entry.questionId) ?? '', answer: entry.answer ?? '' })) : [],
  };
}
