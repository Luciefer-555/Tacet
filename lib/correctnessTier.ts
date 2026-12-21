/**
 * The final ranking: what the sandbox proved, then what the panel thought.
 *
 * The code runner goes first and its hidden-test pass rate is a fact. The AI panel's
 * score is an opinion, and the calibration set showed how far an opinion can
 * drift: the lean panel scored a submission that crashes on empty input (1 of 5
 * tests) at 74 and an off-by-one that passes 3 of 5 at 65. Ordering by the
 * panel would have put the crasher above it, and a company reading that list
 * would have interviewed the wrong student.
 *
 * So the pass rate decides the tier, and the panel only orders submissions
 * inside one tier - where the sandbox genuinely cannot separate them, which is
 * exactly where a reader wants a second opinion about design and clarity.
 *
 * A tier rather than the raw rate, because within a band the difference between
 * 0.85 and 0.95 is usually which hidden cases a problem happens to include, not
 * which student is better. Across bands it is the student.
 */

export interface CorrectnessTier {
  /** Higher is better. Used as the stored sort key, so these numbers are durable. */
  rank: number;
  /** Lowest pass rate in this tier. */
  minPassRate: number;
  label: string;
}

/** Best first. `rank` is persisted on submissions, so never renumber these. */
export const CORRECTNESS_TIERS: CorrectnessTier[] = [
  { rank: 4, minPassRate: 1, label: 'Passes all tests' },
  { rank: 3, minPassRate: 0.8, label: 'Passes most tests' },
  { rank: 2, minPassRate: 0.5, label: 'Passes about half the tests' },
  { rank: 1, minPassRate: 0.000001, label: 'Passes a few tests' },
  { rank: 0, minPassRate: 0, label: 'Passes no tests' },
];

const LOWEST_TIER = CORRECTNESS_TIERS[CORRECTNESS_TIERS.length - 1];

/**
 * The tier a pass rate falls in. Null, undefined and anything out of 0..1 are
 * treated as the worst case they could honestly be: a missing grade is not a
 * good grade.
 */
export function tierOfPassRate(passRate: number | null | undefined): number {
  if (typeof passRate !== 'number' || !Number.isFinite(passRate)) return LOWEST_TIER.rank;
  const rate = Math.min(1, Math.max(0, passRate));
  for (const tier of CORRECTNESS_TIERS) {
    if (rate >= tier.minPassRate) return tier.rank;
  }
  return LOWEST_TIER.rank;
}

export function tierLabel(rank: number | null | undefined): string {
  if (typeof rank !== 'number') return 'Not graded yet';
  return CORRECTNESS_TIERS.find((tier) => tier.rank === rank)?.label ?? 'Not graded yet';
}

/**
 * Ranked-list order in the database: tier, then the panel, then the earliest
 * submission. The raw pass rate is deliberately absent - including it would
 * order within a tier and undo the point of having tiers.
 */
export const RANKED_LIST_SORT = { stagesCompleted: -1, correctnessTier: -1, deepestStageIndex: -1, aiScore: -1, submittedAt: 1 } as const;

interface RankableRow {
  stagesCompleted?: number;
  deepestStageIndex?: number;
  correctnessScore?: number | null;
  correctnessTier?: number | null;
  aiScore?: number | null;
  submittedAt?: Date | string | null;
}

/**
 * The same order as `RANKED_LIST_SORT`, in memory: for tests, exports and any
 * caller holding rows it did not fetch sorted. A submission with no AI score
 * waits at the back of its own tier rather than counting as a zero, because
 * "not ranked yet" is not "ranked badly".
 */
export function finalRankingOrder<T extends RankableRow>(rows: T[]): T[] {
  return [...rows].sort((left, right) => {
    const completedDifference = (right.stagesCompleted ?? 0) - (left.stagesCompleted ?? 0);
    if (completedDifference !== 0) return completedDifference;
    const tierDifference = tierFor(right) - tierFor(left);
    if (tierDifference !== 0) return tierDifference;
    const stageDifference = (right.deepestStageIndex ?? 0) - (left.deepestStageIndex ?? 0);
    if (stageDifference !== 0) return stageDifference;

    const leftScored = typeof left.aiScore === 'number';
    const rightScored = typeof right.aiScore === 'number';
    if (leftScored !== rightScored) return leftScored ? -1 : 1;
    if (leftScored && rightScored && right.aiScore !== left.aiScore) {
      return (right.aiScore as number) - (left.aiScore as number);
    }

    return time(left.submittedAt) - time(right.submittedAt);
  });
}

function tierFor(row: RankableRow): number {
  return typeof row.correctnessTier === 'number' ? row.correctnessTier : tierOfPassRate(row.correctnessScore);
}

function time(value: Date | string | null | undefined): number {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

/**
 * A panel score as a band of ten, for everyone who is not the problem's owner.
 *
 * Three identical lean runs over the calibration set moved individual scores by
 * several points without changing the order, so a raw number carries precision
 * the panel does not have. A band says what the panel found without inviting a
 * student to argue about a point, or a company to read 73 against 71 as a
 * difference between two people.
 */
export function aiScoreBand(score: number | null | undefined): string | null {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  const clamped = Math.min(100, Math.max(0, score));
  if (clamped >= 90) return '90-100';
  const floor = Math.floor(clamped / 10) * 10;
  return `${floor}-${floor + 9}`;
}

/**
 * What a student or a company sees of a submission's scoring: the pass rate,
 * which is the student's own measured result, the correctness tier, and a band.
 * The raw panel score, its rationale and its flags are the owner's working
 * notes and are removed field by field rather than trusted to a projection
 * somewhere downstream.
 */
interface ScoredFields {
  correctnessScore?: number | null;
  correctnessTier?: number | null;
  aiScore?: number | null;
  aiRationale?: string | null;
  aiFlags?: string[] | null;
}

export function publicScoreView<T extends ScoredFields>(submission: T) {
  const { aiScore, aiRationale: _aiRationale, aiFlags: _aiFlags, ...rest } = submission;
  const tier = typeof submission.correctnessTier === 'number'
    ? submission.correctnessTier
    : (typeof submission.correctnessScore === 'number' ? tierOfPassRate(submission.correctnessScore) : null);
  return {
    ...rest,
    correctnessTier: tier,
    correctnessTierLabel: tierLabel(tier),
    aiScoreBand: aiScoreBand(aiScore),
  };
}

/**
 * A pipeline stage that fills in the tier for rows that do not carry it.
 *
 * The tier is stored when a submission is graded, but a row written before this
 * existed - or by any path that sets `correctnessScore` without it - would have
 * the field missing, and MongoDB sorts a missing field below every number. One
 * such row among graded ones silently reorders the whole list, which an API
 * probe caught. So the query derives the tier rather than trusting it to be
 * there, and the boundaries come from CORRECTNESS_TIERS so there is still only
 * one definition of a tier in the system.
 */
export function correctnessTierStage() {
  return {
    $addFields: {
      stagesCompleted: { $ifNull: ['$stagesCompleted', 0] },
      deepestStageIndex: { $ifNull: ['$deepestStageIndex', 0] },
      correctnessTier: {
        $ifNull: [
          '$correctnessTier',
          {
            $switch: {
              branches: CORRECTNESS_TIERS.filter((tier) => tier.minPassRate > 0).map((tier) => ({
                case: { $gte: [{ $ifNull: ['$correctnessScore', 0] }, tier.minPassRate] },
                then: tier.rank,
              })),
              default: LOWEST_TIER.rank,
            },
          },
        ],
      },
    },
  };
}
