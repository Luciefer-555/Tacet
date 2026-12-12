/**
 * The hint bulb (spec 6): practice only, tiered, timed, recorded, and
 * switchable off by the company that owns the challenge.
 *
 * Practice only is the rule that matters. A hint on a ranked or timed challenge
 * would quietly change what a company is being told about a student, so the
 * bulb exists only on a public practice problem — `isPublicPracticeProblem` in
 * lib/access.ts, the same test the access rules use — and never on anything
 * timed. Both are checked here and in the route, from the stored problem.
 *
 * Timed and in order: a tier is takeable only once its delay has passed and the
 * tier before it has been taken, so a student cannot jump to the answer by
 * asking the route for tier 3.
 *
 * Pure: no database, no network, no model. The hints are written by the
 * challenge's author, so there is nothing to generate.
 */

import { isPublicPracticeProblem, type AccessProblem } from './access';

export const MAX_HINT_TIERS = 3;
/** Seconds from opening the problem before each tier may be taken. */
export const HINT_TIER_DELAYS_SECONDS = [120, 420, 900] as const;
export const HINT_TEXT_MAX_CHARS = 400;

export interface HintTier {
  tier: number;
  text: string;
}

export interface HintsSpec {
  enabled?: boolean;
  tiers?: HintTier[];
}

/**
 * Omits AccessProblem's `_id: string`: a problem read with `.lean()` carries an
 * ObjectId, and only `isPublicPracticeProblem` is called on it here, which does
 * not look at the id.
 */
export interface HintProblem extends Omit<AccessProblem, '_id' | 'postedBy'> {
  stageIndex?: number;
  _id: unknown;
  postedBy?: unknown;
  timeLimit?: number | null;
  hints?: HintsSpec | null;
}

/** The fields isPublicPracticeProblem reads, with the ids as strings. */
function asAccessProblem(problem: HintProblem): AccessProblem {
  return {
    ...problem,
    _id: String(problem._id),
    postedBy: problem.postedBy === undefined ? undefined : String(problem.postedBy),
  } as AccessProblem;
}

export interface TakenHint {
  tier: number;
  takenAt: Date | string;
}

export interface HintRound {
  startedAt: Date | string;
  unlocked: TakenHint[];
}

/**
 * Why this problem has no bulb at all, or null when it has one. The student UI
 * shows nothing when this returns a reason; the route refuses.
 */
export function hintsUnavailableReason(problem: HintProblem | null | undefined): string | null {
  if (!problem) return 'This problem does not exist.';
  if (!isPublicPracticeProblem(asAccessProblem(problem))) {
    return 'Hints are for practice problems only. This one is an assessment.';
  }
  if (problem.timeLimit) {
    return 'Hints are for practice problems only, and this one is timed.';
  }
  if (problem.hints?.enabled !== true) {
    return 'Hints are turned off on this problem.';
  }
  const tiers = problem.hints?.tiers ?? [];
  if (tiers.length === 0) {
    return 'This problem has no hints written for it.';
  }
  return null;
}

export interface TierView {
  tier: number;
  /** Its delay has passed. */
  unlocked: boolean;
  /** It may be taken right now: unlocked, and the tier before it is taken. */
  takeable: boolean;
  taken: boolean;
  secondsLeft: number;
  /** Only ever set for a tier the student has actually taken. */
  text: string | null;
}

export interface HintView {
  tiers: TierView[];
  takenCount: number;
}

function delayFor(tier: number): number {
  return HINT_TIER_DELAYS_SECONDS[tier - 1] ?? HINT_TIER_DELAYS_SECONDS[HINT_TIER_DELAYS_SECONDS.length - 1];
}

/**
 * What this student may see right now.
 *
 * A hint's text is returned only for a tier they have taken. An unlocked but
 * untaken hint carries no text at all, so the payload cannot be read ahead of
 * the click, and taking it is a deliberate act that gets recorded.
 */
export function hintAvailability(problem: HintProblem, round: HintRound, now: Date = new Date()): HintView {
  const tiers = (problem.hints?.tiers ?? []).slice().sort((left, right) => left.tier - right.tier);
  const startedAt = new Date(round.startedAt).getTime();
  const elapsed = Math.max(0, Math.floor((now.getTime() - startedAt) / 1000));
  const taken = new Map((round.unlocked ?? []).map((entry) => [entry.tier, entry]));

  let previousTaken = true;
  const views: TierView[] = tiers.map((entry) => {
    const delay = delayFor(entry.tier);
    const unlocked = elapsed >= delay;
    const isTaken = taken.has(entry.tier);
    const view: TierView = {
      tier: entry.tier,
      unlocked,
      takeable: unlocked && previousTaken && !isTaken,
      taken: isTaken,
      secondsLeft: Math.max(0, delay - elapsed),
      text: isTaken ? entry.text : null,
    };
    previousTaken = isTaken;
    return view;
  });

  return { tiers: views, takenCount: views.filter((view) => view.taken).length };
}

/** The tier this student may take next, or null when there is none. */
export function nextTakeableTier(problem: HintProblem, round: HintRound, now: Date = new Date()): number | null {
  const view = hintAvailability(problem, round, now);
  return view.tiers.find((tier) => tier.takeable)?.tier ?? null;
}

/**
 * Why a written hint set must not be stored, or null when it may be. Tiers must
 * be 1, then 2, then 3 — no gaps, no duplicates, no fourth — because the delays
 * and the take-in-order rule are indexed by the tier number.
 */
export function validateHintTiers(tiers: unknown): string | null {
  if (!Array.isArray(tiers)) return 'Hints must be a list.';
  if (tiers.length > MAX_HINT_TIERS) return `A problem may have at most ${MAX_HINT_TIERS} hints.`;

  for (let index = 0; index < tiers.length; index += 1) {
    const entry = tiers[index] as { tier?: unknown; text?: unknown };
    if (entry?.tier !== index + 1) {
      return `Hints must be numbered ${Array.from({ length: tiers.length }, (_unused, i) => i + 1).join(', ')} in order.`;
    }
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (text.length === 0) return `Hint ${index + 1} has no text.`;
    if (text.length > HINT_TEXT_MAX_CHARS) return `Hint ${index + 1} is longer than ${HINT_TEXT_MAX_CHARS} characters.`;
  }
  return null;
}

export interface HintsEditRefusal {
  status: number;
  body: { success: false; error: string };
}

/**
 * Why an owner's edit to the hints must not be stored, or null when it may be.
 *
 * Switching the bulb off is allowed on any challenge — a company must always be
 * able to disable it, including on a challenge where it was never shown.
 * Switching it on is refused where it could never be shown, so an author does
 * not write three hints and wonder why no student sees them.
 */
export function hintsEditRefusal(
  problem: HintProblem,
  edit: { hints?: HintsSpec }
): HintsEditRefusal | null {
  if (edit.hints === undefined) return null;
  const refuse = (error: string): HintsEditRefusal => ({ status: 400, body: { success: false, error } });

  if (edit.hints.enabled !== true) {
    // Turning them off never needs the problem to be practice.
    return null;
  }
  if (!isPublicPracticeProblem(asAccessProblem(problem)) || problem.timeLimit) {
    return refuse('Hints can only be switched on for an untimed practice problem.');
  }
  const invalid = validateHintTiers(edit.hints.tiers ?? []);
  if (invalid) return refuse(invalid);
  if ((edit.hints.tiers ?? []).length === 0) return refuse('Write at least one hint before switching hints on.');

  return null;
}
