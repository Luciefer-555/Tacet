/**
 * What each audience sees of a Judge result.
 *
 * Three audiences, three views, all allowlists. `ownerJudgeView` in
 * `judge.ts` keeps the raw numbers because the owner owns the calibration and
 * needs to see drift. Nobody else gets a number: the live calibration measured
 * spreads of 16 to 23 points between runs on the same transcript, so a raw
 * score would be a figure that changes when nothing about the candidate did.
 *
 * Bands are honest about that. They are also the only thing anyone needs:
 * advisory means advisory, and a number invites arithmetic that the measurement
 * does not support.
 */

import { GHOST_IDS, type GhostId } from '@/lib/pacman/roles';
import {
  JUDGE_AXES,
  overallBandOf,
  sharedJudgeView,
  type JudgeAxis,
  type JudgeResult,
} from '@/lib/pacman/judge';
import { blindCandidateLabel } from '@/lib/blindReview';

export interface CandidateJudgeView {
  readonly scored: boolean;
  /** One band for the round, or null when it has not been scored. */
  readonly band: string | null;
  readonly advisory: true;
  readonly affectsCorrectness: false;
  readonly note: string;
}

/**
 * The candidate's end screen. One band, not four, and no per-ghost breakdown:
 * a candidate who can see which axis cost them will perform that axis next
 * time instead of answering the question.
 */
export function candidateJudgeView(result: JudgeResult): CandidateJudgeView {
  const axes = result.perGhost[GHOST_IDS[0]];
  void axes;
  // The band is of the whole round: the mean across every ghost's axes, so one
  // hostile ghost cannot define the result.
  const all = GHOST_IDS.flatMap((id) => JUDGE_AXES.map((axis) => result.perGhost[id][axis]))
    .filter((value): value is number => typeof value === 'number');
  const mean = all.length === 0 ? null : all.reduce((sum, value) => sum + value, 0) / all.length;

  return {
    scored: result.scored,
    band: result.scored && mean !== null
      ? overallBandOf(Object.fromEntries(JUDGE_AXES.map((axis) => [axis, mean])) as Readonly<Record<JudgeAxis, number>>)
      : null,
    advisory: true,
    affectsCorrectness: false,
    note: 'This is a note on how the discussion went. It is advisory: it is not a pass or a fail, and it is not part of whether your code was correct.',
  };
}

export interface CompanyJudgeViewOptions {
  readonly viewerRole: string | undefined;
  readonly rank: number | null | undefined;
  /**
   * The candidate's identity, if the caller happens to have it. It is accepted
   * and then not used, which is the point: this view cannot leak what it never
   * copies, and a caller that passes it by accident is not punished with a leak.
   */
  readonly candidate?: Record<string, unknown>;
}

export interface CompanyJudgeView {
  readonly scored: boolean;
  readonly candidateLabel: string;
  readonly perGhost: Readonly<Record<GhostId, Readonly<Record<JudgeAxis, string | null>>>>;
  readonly band: string | null;
  readonly advisory: true;
  readonly affectsCorrectness: false;
}

/**
 * A company's view, under the blind rules the rest of review already follows:
 * a positional label rather than a name, and bands rather than numbers. The
 * `candidate` option is deliberately ignored.
 */
export function companyJudgeView(result: JudgeResult, options: CompanyJudgeViewOptions): CompanyJudgeView {
  const shared = sharedJudgeView(result);
  return {
    scored: shared.scored,
    candidateLabel: blindCandidateLabel(options.rank),
    perGhost: shared.perGhost,
    band: candidateJudgeView(result).band,
    advisory: true,
    affectsCorrectness: false,
  };
}
