/**
 * The silent Judge.
 *
 * It never addresses the candidate and never appears in a transcript. It reads
 * one afterwards and marks it against the rubric in `lib/pacman/roles.ts`.
 *
 * Three rules this file exists to keep:
 *
 *  - Advisory only. The result carries `affectsCorrectness: false` and nothing
 *    here produces a pass, a fail or a rejection. Correctness is decided by
 *    executed tests in the sandbox, and a debate round does not touch it.
 *  - Unscored is not zero. A missing or malformed model reply leaves every axis
 *    `null`. Scoring a candidate zero because a provider timed out would be a
 *    worse error than having no score.
 *  - A raw number is owner-only. Measured panel variance on the ranking side
 *    moved identical runs by up to 41 points, so a precise-looking figure in
 *    front of a candidate or a company would be false precision. They get the
 *    same bands the ranking path uses.
 */

import { aiScoreBand } from '@/lib/correctnessTier';
import { GHOST_IDS, JUDGE, type GhostId } from '@/lib/pacman/roles';

export const JUDGE_AXES = Object.freeze(['clarity', 'reasoning', 'evidence', 'handling pressure'] as const);
export type JudgeAxis = (typeof JUDGE_AXES)[number];

export type AxisScores = Readonly<Record<JudgeAxis, number>>;
export type MaybeAxisScores = Readonly<Record<JudgeAxis, number | null>>;

export interface JudgePayload {
  readonly perGhost: Readonly<Record<GhostId, AxisScores>>;
}

export interface JudgeResult {
  readonly scored: boolean;
  readonly advisory: true;
  readonly affectsCorrectness: false;
  readonly perGhost: Readonly<Record<GhostId, MaybeAxisScores>>;
}

export interface TranscriptTurn {
  readonly speaker: string;
  readonly text: string;
}

function emptyAxes(): MaybeAxisScores {
  return { clarity: null, reasoning: null, evidence: null, 'handling pressure': null };
}

function isScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

/**
 * A model's reply is a string until proven otherwise. Anything missing an axis,
 * a ghost, or carrying a number outside 0-100 is rejected whole rather than
 * patched: a partially trusted payload is the one that produces a score nobody
 * can account for.
 */
export function parseJudgePayload(raw: string | null | undefined): JudgePayload | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const perGhost = (parsed as { perGhost?: unknown })?.perGhost;
  if (!perGhost || typeof perGhost !== 'object') return null;

  const out: Record<string, AxisScores> = {};
  for (const id of GHOST_IDS) {
    const axes = (perGhost as Record<string, unknown>)[id];
    if (!axes || typeof axes !== 'object') return null;
    const scores: Record<string, number> = {};
    for (const axis of JUDGE_AXES) {
      const value = (axes as Record<string, unknown>)[axis];
      if (!isScore(value)) return null;
      scores[axis] = value;
    }
    out[id] = scores as unknown as AxisScores;
  }
  return { perGhost: out as unknown as JudgePayload['perGhost'] };
}

/**
 * The marked transcript. `payload` is what the Judge model returned, already
 * validated by `parseJudgePayload`, or null when there is nothing usable.
 */
export function judgeTranscript(
  transcript: readonly TranscriptTurn[],
  payload: JudgePayload | null
): JudgeResult {
  void transcript;
  const perGhost = Object.fromEntries(
    GHOST_IDS.map((id) => [id, payload ? payload.perGhost[id] : emptyAxes()])
  ) as JudgeResult['perGhost'];
  return { scored: payload !== null, advisory: true, affectsCorrectness: false, perGhost };
}

/** The owner's working view: the raw numbers, because they own the calibration. */
export function ownerJudgeView(result: JudgeResult) {
  return {
    scored: result.scored,
    advisory: result.advisory as true,
    affectsCorrectness: result.affectsCorrectness as false,
    perGhost: result.perGhost,
  };
}

function bandAxes(axes: MaybeAxisScores): Readonly<Record<JudgeAxis, string | null>> {
  return Object.fromEntries(
    JUDGE_AXES.map((axis) => [axis, aiScoreBand(axes[axis])])
  ) as Readonly<Record<JudgeAxis, string | null>>;
}

/**
 * What a candidate or a company sees. Bands only, and no rubric guidance: a
 * candidate who knows how an axis is read performs the axis instead of
 * answering the question.
 */
export function sharedJudgeView(result: JudgeResult) {
  return {
    scored: result.scored,
    advisory: result.advisory as true,
    affectsCorrectness: result.affectsCorrectness as false,
    perGhost: Object.fromEntries(
      GHOST_IDS.map((id) => [id, bandAxes(result.perGhost[id])])
    ) as Readonly<Record<GhostId, Readonly<Record<JudgeAxis, string | null>>>>,
  };
}

/** One band for the round, from the mean of the axes it has. */
export function overallBandOf(axes: MaybeAxisScores): string {
  const present = JUDGE_AXES.map((axis) => axes[axis]).filter((value): value is number => typeof value === 'number');
  if (present.length === 0) return '0-9';
  const mean = present.reduce((sum, value) => sum + value, 0) / present.length;
  return aiScoreBand(mean) ?? '0-9';
}

/** The axes, for a prompt. The guidance stays here and is never serialised out. */
export function judgeRubricForPrompt(): string {
  return JUDGE.rubric.map((axis) => `${axis.axis}: ${axis.guidance}`).join('\n');
}
