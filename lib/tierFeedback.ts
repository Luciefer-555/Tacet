/**
 * What a student is told about their submission (Phase A step 8).
 *
 * Generated from the correctness tier, which comes from the sandbox running
 * hidden tests — something that happened, not something a model thought. The
 * panel's score is not mentioned at all: three identical lean runs over the
 * calibration set moved individual scores by up to 41 points without changing
 * the order, so a number would invite an argument it cannot survive, and a
 * student cannot act on it anyway.
 *
 * Each tier says what the tests showed and what to do next. Nothing here names
 * a score, a hundred-point scale, the panel or the AI.
 */

import { CORRECTNESS_TIERS } from '@/lib/correctnessTier';

export interface TierFeedback {
  tier: number | null;
  headline: string;
  detail: string;
}

export const TIER_FEEDBACK: Record<string, Omit<TierFeedback, 'tier'>> = Object.freeze({
  all: {
    headline: 'Every test passed.',
    detail:
      'Your solution handled every case the problem was checked against, including the ones you could not see. If you want to go further, read your own code again and ask whether someone joining the project next month would follow it.',
  },
  most: {
    headline: 'Most tests passed.',
    detail:
      'The main path works. What is left is usually an edge: an empty input, a single item, a value at the limit, or two items that compare equal. Write down the smallest input you can think of and walk your code through it by hand.',
  },
  half: {
    headline: 'About half the tests passed.',
    detail:
      'Part of the problem is solved and part of it is not. That pattern usually means one rule in the statement was read differently than intended. Read the problem again line by line and check each sentence against what your code does.',
  },
  few: {
    headline: 'A few tests passed.',
    detail:
      'Something runs, which is a start. Work from one case you can see: make that one correct end to end before changing anything else, then try the next.',
  },
  none: {
    headline: 'No tests passed yet.',
    detail:
      'Either the code did not run or it answered differently everywhere. Run it on the example in the problem statement first and compare the two outputs character by character; the difference is usually smaller than it looks.',
  },
  pending: {
    headline: 'Your work is still being reviewed.',
    detail:
      'The tests have been recorded and the review is still in progress. Nothing more is needed from you; check back shortly.',
  },
});

const BY_TIER: Record<number, keyof typeof TIER_FEEDBACK> = {
  4: 'all',
  3: 'most',
  2: 'half',
  1: 'few',
  0: 'none',
};

/**
 * The feedback for a tier. A submission with no tier is told it is still being
 * reviewed rather than being given the worst verdict by default.
 */
export function tierFeedback(tier: number | null | undefined): TierFeedback {
  if (typeof tier !== 'number' || !Number.isFinite(tier)) {
    return { tier: null, ...TIER_FEEDBACK.pending };
  }
  const key = BY_TIER[tier];
  if (!key) return { tier: null, ...TIER_FEEDBACK.pending };
  return { tier, ...TIER_FEEDBACK[key] };
}

/** Every tier has feedback. A tier added to the ranking without a sentence here would be a gap. */
export function tiersWithoutFeedback(): number[] {
  return CORRECTNESS_TIERS.filter((tier) => !BY_TIER[tier.rank]).map((tier) => tier.rank);
}
