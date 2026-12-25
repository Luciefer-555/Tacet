/**
 * Database side of the AI-assisted round (spec 4).
 *
 * The student-facing functions are scoped to the calling student's own id, and
 * the stage they read is the stored one — never a stage the client sent. The
 * owner-facing read is reached only after lib/scope `ownedProblemFilter` has
 * established ownership in the route.
 */

import { Types } from 'mongoose';

import AiRound from '@/models/aiRound';
import Submission from '@/models/submission';
import { candidateNames, unnamedCandidate } from '@/lib/candidateNames';
import {
  advanceStage,
  assistantRateRefusal,
  assistantRefusal,
  ASSISTANT_MAX_OUTPUT_TOKENS,
  buildAssistantMessages,
  type AiExchangeOutcome,
  type AiRoundStage,
  type AssistantRefusal,
} from './aiRound';
import { askNim, AssistantUnavailableError } from './nimClient';
import type { AssistantAllowance } from './recoveryRateLimit';

const DUPLICATE_KEY = 11000;

export interface AiExchange {
  stage: number;
  prompt: string;
  response: string;
  outcome?: AiExchangeOutcome;
  createdAt: Date | string;
}

export interface StudentAiRound {
  stage: number;
  prompts: AiExchange[];
}

function toObjectId(value: unknown): Types.ObjectId | string {
  const text = String(value);
  return Types.ObjectId.isValid(text) ? new Types.ObjectId(text) : text;
}

function filterFor(problemId: unknown, studentId: string) {
  return { problemId: toObjectId(problemId), studentId: toObjectId(studentId) };
}

/**
 * The round as this student may see it. An answer that arrived after they left
 * the stage is in the log for the owner, never here: reading it back would give
 * a stage 3 student the help stage 3 is without.
 */
async function readRound(problemId: unknown, studentId: string): Promise<StudentAiRound | null> {
  const row = (await AiRound.findOne(filterFor(problemId, studentId))
    .select('stage prompts')
    .lean()) as unknown as StudentAiRound | null;
  if (!row) return null;
  return {
    ...row,
    prompts: (row.prompts ?? []).map((entry) => (entry.outcome === 'stage_changed' ? { ...entry, response: '' } : entry)),
  };
}

/**
 * This student's round, opened at stage 1 on first ask. Opening it is not the
 * same as using the assistant: stage 1 is the stage without one.
 */
export async function openStudentAiRound(problemId: unknown, studentId: string): Promise<StudentAiRound> {
  const existing = await readRound(problemId, studentId);
  if (existing) return existing;

  try {
    await AiRound.create({ ...filterFor(problemId, studentId), stage: 1 });
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
  }
  return (await readRound(problemId, studentId)) ?? { stage: 1, prompts: [] };
}

export type StageOutcome =
  | { ok: true; round: StudentAiRound }
  | { ok: false; reason: string };

/**
 * Move this student to the next stage. Guarded on the stage the database holds,
 * so two requests cannot both advance it, and refused outright if it would move
 * backwards — a student who could return to stage 2 after entering stage 3
 * could ask the assistant for the work stage 3 exists to measure.
 */
export async function advanceStudentStage(
  problemId: unknown,
  studentId: string,
  requested: unknown
): Promise<StageOutcome> {
  const round = await openStudentAiRound(problemId, studentId);
  const change = advanceStage(round.stage, requested);
  if (!change.ok) return { ok: false, reason: change.reason };

  const written = await AiRound.updateOne(
    { ...filterFor(problemId, studentId), stage: round.stage },
    { $set: { stage: change.stage, stageEnteredAt: new Date() } },
  );
  if (written.modifiedCount !== 1) {
    return { ok: false, reason: 'The stage changed while you were asking. Reload the challenge.' };
  }

  return { ok: true, round: (await readRound(problemId, studentId)) ?? { stage: change.stage, prompts: [] } };
}

export type AskOutcome =
  | { ok: true; response: string; round: StudentAiRound }
  | { ok: false; refusal: AssistantRefusal };

interface ProblemForAssistant {
  _id: unknown;
  title?: string;
  description?: string;
  language?: string | null;
  testCases?: Array<{ input?: string; expectedOutput?: string; hidden?: boolean }>;
}

/**
 * Ask the assistant, and log the exchange.
 *
 * The stage is re-read from the database on every request, so stage 3 is
 * enforced here whatever the client believes. The prompt is built from an
 * explicit list of fields (lib/aiRound.ts), so hidden cases and the reference
 * solution are never part of it. Every question that reached the assistant is
 * logged, including one it failed to answer and one it answered too late.
 */
export async function askAssistant(
  problem: ProblemForAssistant,
  studentId: string,
  prompt: string,
  { code = '', language = '', ask = askNim, admit }: {
    code?: string;
    language?: string;
    ask?: typeof askNim;
    /** The rate limit, asked only once a question is about to reach the model. */
    admit?: () => Promise<AssistantAllowance>;
  } = {}
): Promise<AskOutcome> {
  const round = await openStudentAiRound(problem._id, studentId);
  const refusal = assistantRefusal(round);
  if (refusal) return { ok: false, refusal };
  const allowance = await admit?.();
  if (allowance && !allowance.allowed) return { ok: false, refusal: assistantRateRefusal(allowance) };

  const messages = buildAssistantMessages({ problem, code, language, prompt });

  const logExchange = (outcome: AiExchangeOutcome, response: string, guard: { stage?: number } = {}) => AiRound.updateOne(
    { ...filterFor(problem._id, studentId), ...guard },
    { $push: { prompts: { stage: round.stage, prompt: String(prompt), response, outcome, createdAt: new Date() } } },
  );

  let response: string;
  try {
    // Named rather than left to the default, so the figure this call depends on
    // is visible at the call site. It was measured live against the real model:
    // see the comment on the constant.
    response = await ask(messages, { maxTokens: ASSISTANT_MAX_OUTPUT_TOKENS });
  } catch (error) {
    await logExchange('failed', '');
    if (error instanceof AssistantUnavailableError) {
      return { ok: false, refusal: { code: error.code, error: error.message } };
    }
    throw error;
  }

  // Guarded on the stage again: if the student advanced to stage 3 while the
  // model was answering, the answer is logged for the owner and withheld from them.
  const written = await logExchange('answered', response, { stage: round.stage });
  if (written.modifiedCount !== 1) {
    await logExchange('stage_changed', response);
    return {
      ok: false,
      refusal: { code: 'ASSISTANT_NOT_IN_THIS_STAGE', error: 'The stage changed while the assistant was answering.' },
    };
  }

  return { ok: true, response, round: (await readRound(problem._id, studentId)) ?? round };
}

export interface OwnerAiRoundRow {
  studentName: string;
  stage: number;
  promptCount: number;
  prompts: AiExchange[];
}

/**
 * Every round on this challenge, for its owner. This is the log spec 4 says
 * companies see: who asked, in which stage, what they asked and what came back.
 * Every string in it is student- or model-controlled, so the panel that renders
 * it renders text, never markup.
 */
export async function loadOwnerAiRounds(problem: { _id: unknown; problemFormat?: string | null }, viewerRole?: string): Promise<OwnerAiRoundRow[]> {
  const rounds = (await AiRound.find({ problemId: problem._id })
    .select('studentId stage prompts')
    .limit(500)
    .lean()) as unknown as Array<{
    studentId: unknown;
    stage?: number;
    prompts?: AiExchange[];
  }>;
  if (rounds.length === 0) return [];

  const names = await candidateNames(problem, rounds.map((entry) => String(entry.studentId)), viewerRole);

  return rounds
    .map((entry) => ({
      studentName: names.get(String(entry.studentId))?.name ?? unnamedCandidate(viewerRole),
      stage: entry.stage ?? 1,
      promptCount: (entry.prompts ?? []).length,
      prompts: entry.prompts ?? [],
    }))
    .sort((left, right) => right.promptCount - left.promptCount);
}

/** The student's current code on this challenge, which the assistant is shown. */
export async function latestStudentCode(problemId: unknown, studentId: string): Promise<{ code: string; language: string }> {
  const submission = (await Submission.findOne(filterFor(problemId, studentId))
    .select('code language')
    .lean()) as { code?: string; language?: string } | null;
  return { code: submission?.code ?? '', language: String(submission?.language ?? '') };
}

export type { AiRoundStage };
