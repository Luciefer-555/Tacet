/**
 * Database side of the hint bulb (spec 6).
 *
 * The clock starts when the student first opens the bulb and is never reset:
 * `startedAt` is written once and `unlocked` only ever grows. Whether a tier may
 * be taken is decided by lib/hints.ts from the stored round and the stored
 * problem, never from the request.
 */

import { Types } from 'mongoose';

import HintRound, { StageHintRound } from '@/models/hintRound';
import { hintAvailability, hintsUnavailableReason, type HintView } from './hints';

const DUPLICATE_KEY = 11000;

interface StoredRound {
  startedAt: Date | string;
  unlocked: Array<{ tier: number; takenAt: Date | string }>;
}

type HintProblem = Parameters<typeof hintAvailability>[0];

function toObjectId(value: unknown): Types.ObjectId | string {
  const text = String(value);
  return Types.ObjectId.isValid(text) ? new Types.ObjectId(text) : text;
}

function modelFor(stageIndex?: number) { return Number.isInteger(stageIndex) ? StageHintRound : HintRound; }
function filterFor(problemId: unknown, studentId: string, stageIndex?: number) {
  return { problemId: toObjectId(problemId), studentId: toObjectId(studentId), ...(Number.isInteger(stageIndex) ? { stageIndex } : {}) };
}

async function read(problemId: unknown, studentId: string, stageIndex?: number): Promise<StoredRound | null> {
  return (await modelFor(stageIndex).findOne(filterFor(problemId, studentId, stageIndex))
    .select('startedAt unlocked')
    .lean()) as unknown as StoredRound | null;
}

/** This student's hint round, created on first look. Creating it starts the clock. */
export async function openHintRound(problemId: unknown, studentId: string, stageIndex?: number): Promise<StoredRound> {
  const existing = await read(problemId, studentId, stageIndex);
  if (existing) return existing;

  try {
    await modelFor(stageIndex).create({ ...filterFor(problemId, studentId, stageIndex), startedAt: new Date(), unlocked: [] });
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
  }
  return (await read(problemId, studentId, stageIndex)) ?? { startedAt: new Date(), unlocked: [] };
}

export type HintOutcome =
  | { ok: true; view: HintView }
  | { ok: false; code: string; error: string };

/** The student's own view of the bulb, or the reason there is none. */
export async function hintViewFor(problem: HintProblem, studentId: string): Promise<HintOutcome> {
  const unavailable = hintsUnavailableReason(problem);
  if (unavailable) return { ok: false, code: 'HINTS_UNAVAILABLE', error: unavailable };

  const round = await openHintRound(problem._id, studentId, problem.stageIndex);
  return { ok: true, view: hintAvailability(problem, round) };
}

/**
 * Take one hint.
 *
 * The tier must be takeable according to the stored round: its delay passed and
 * the tier before it taken. The write is guarded on the number of hints already
 * taken, so two requests cannot both take the same tier, and the view returned
 * afterwards is recomputed from what was stored.
 */
export async function takeHint(problem: HintProblem, studentId: string, tier: unknown): Promise<HintOutcome> {
  const unavailable = hintsUnavailableReason(problem);
  if (unavailable) return { ok: false, code: 'HINTS_UNAVAILABLE', error: unavailable };

  const round = await openHintRound(problem._id, studentId, problem.stageIndex);
  const view = hintAvailability(problem, round);
  const asked = view.tiers.find((entry) => entry.tier === tier);

  if (!asked) return { ok: false, code: 'NO_SUCH_HINT', error: 'That hint does not exist on this problem.' };
  if (asked.taken) return { ok: false, code: 'ALREADY_TAKEN', error: 'You already have that hint.' };
  if (!asked.unlocked) {
    return {
      ok: false,
      code: 'HINT_NOT_READY',
      error: `That hint is not available yet. Try again in ${asked.secondsLeft} seconds.`,
    };
  }
  if (!asked.takeable) {
    return { ok: false, code: 'EARLIER_HINT_FIRST', error: 'Take the earlier hint first.' };
  }

  const written = await modelFor(problem.stageIndex).updateOne(
    { ...filterFor(problem._id, studentId, problem.stageIndex), [`unlocked.${view.takenCount}`]: { $exists: false } },
    { $push: { unlocked: { tier: asked.tier, takenAt: new Date() } } },
  );
  if (written.modifiedCount !== 1) {
    return { ok: false, code: 'HINT_RACED', error: 'That hint was not recorded. Reload and try again.' };
  }

  const after = await read(problem._id, studentId, problem.stageIndex);
  return { ok: true, view: hintAvailability(problem, after ?? round) };
}

/** How many hints this student took on each of these problems, for a profile. */
export async function hintsTakenByStudent(studentId: string): Promise<Map<string, number>> {
  const rows = (await HintRound.find({ studentId: toObjectId(studentId) })
    .select('problemId unlocked')
    .limit(500)
    .lean()) as unknown as Array<{ problemId: unknown; unlocked?: unknown[] }>;
  const staged = await StageHintRound.find({ studentId: toObjectId(studentId) }).select('problemId unlocked').limit(500).lean() as unknown as Array<{ problemId: unknown; unlocked?: unknown[] }>;
  const totals = new Map<string, number>();
  for (const row of [...rows, ...staged]) totals.set(String(row.problemId), (totals.get(String(row.problemId)) ?? 0) + (row.unlocked ?? []).length);
  return totals;
}
