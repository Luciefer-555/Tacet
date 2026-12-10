/**
 * Human validation of the ranking (Phase A step 5).
 *
 * The calibration set measured the panel against an order I wrote myself, which
 * proves the panel agrees with me and nothing more. This measures it against
 * reviewers ranking real submissions by hand: Spearman of the human order
 * against the system's final order, on the same submissions.
 *
 * Two deliberate properties:
 *  - the sheet a reviewer fills in carries the work and no identity, and no AI
 *    score or tier either, because a reviewer shown the system's answer is no
 *    longer an independent measurement;
 *  - the shuffle is seeded, so a disagreement can be reproduced from the seed
 *    rather than argued about.
 */

import { finalRankingOrder } from '@/lib/correctnessTier';

export interface ValidationRow {
  _id: unknown;
  correctnessScore?: number | null;
  correctnessTier?: number | null;
  aiScore?: number | null;
  submittedAt?: Date | string | null;
  code?: string | null;
  content?: string | null;
  language?: string | null;
}

export interface SheetEntry {
  id: string;
  label: string;
  language: string | null;
  work: string;
}

export interface BlindReviewSheet {
  problem: string | null;
  seed: string;
  instructions: string;
  submissions: SheetEntry[];
  /** The reviewer's answer: the labels, best first. */
  humanOrder: string[];
}

export interface AgreementSummary {
  submissions: number;
  spearman: number;
  invertedPairs: number;
  totalPairs: number;
  sameTopChoice: boolean;
}

function idOf(row: ValidationRow): string {
  return String(row._id);
}

/** Average ranks, so ties do not depend on the order the rows happened to be in. */
function ranksOf(values: number[]): number[] {
  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((left, right) => left.value - right.value);

  const ranks = new Array<number>(values.length);
  let position = 0;
  while (position < indexed.length) {
    let end = position;
    while (end + 1 < indexed.length && indexed[end + 1].value === indexed[position].value) end += 1;
    const shared = (position + end) / 2 + 1;
    for (let at = position; at <= end; at += 1) ranks[indexed[at].index] = shared;
    position = end + 1;
  }
  return ranks;
}

/**
 * Spearman's rank correlation. Returns 0 — not NaN — when one series has no
 * variation at all, because "every value identical" means there is no order to
 * correlate with, and NaN propagating into a report is worse than a 0 that is
 * explained.
 */
export function spearman(left: number[], right: number[]): number {
  if (left.length !== right.length) throw new Error('spearman needs two series of the same length');
  if (left.length < 2) throw new Error('spearman needs at least two values');

  const leftRanks = ranksOf(left);
  const rightRanks = ranksOf(right);
  const n = left.length;
  const mean = (n + 1) / 2;

  let covariance = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let index = 0; index < n; index += 1) {
    const leftDelta = leftRanks[index] - mean;
    const rightDelta = rightRanks[index] - mean;
    covariance += leftDelta * rightDelta;
    leftVariance += leftDelta * leftDelta;
    rightVariance += rightDelta * rightDelta;
  }

  if (leftVariance === 0 || rightVariance === 0) return 0;
  return covariance / Math.sqrt(leftVariance * rightVariance);
}

/** The submissions in the order the ranked list would show them, best first. */
export function systemOrderIds(rows: ValidationRow[]): string[] {
  return finalRankingOrder(rows).map(idOf);
}

/** A small seeded generator, so a sheet can be rebuilt from its seed. */
function seededShuffle<T>(items: T[], seed: string): T[] {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    state ^= seed.charCodeAt(index);
    state = Math.imul(state, 16777619) >>> 0;
  }
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };

  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled;
}

function labelAt(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (index < letters.length) return letters[index];
  const first = Math.floor(index / letters.length) - 1;
  return `${letters[first]}${letters[index % letters.length]}`;
}

/**
 * The sheet a reviewer ranks. No name, no email, no college, no AI score and no
 * tier: only the work, under a label, in a seeded order that is not the
 * system's.
 */
export function blindReviewSheet(
  rows: ValidationRow[],
  options: { seed?: string; problem?: string | null } = {}
): BlindReviewSheet {
  const seed = options.seed ?? 'tacet-human-validation';
  const shuffled = seededShuffle(rows, seed);

  return {
    problem: options.problem ?? null,
    seed,
    instructions:
      'Rank these by how well they solve the problem, best first, and write the labels in humanOrder. ' +
      'Judge the work only; you are not told what the system thought.',
    submissions: shuffled.map((row, index) => ({
      id: idOf(row),
      label: labelAt(index),
      language: row.language ?? null,
      work: row.code ?? row.content ?? '',
    })),
    humanOrder: [],
  };
}

/**
 * Spearman of a reviewer's order against the system's, over the same
 * submissions. Accepts ids, or the sheet's labels when `labels` is given.
 *
 * It refuses a partial answer. A reviewer who ranked five of six submissions
 * has measured something else, and correlating it anyway would produce a number
 * that looks like a result.
 */
export function humanAgreement(
  humanOrder: string[],
  rows: ValidationRow[],
  options: { labels?: SheetEntry[] } = {}
): AgreementSummary {
  if (rows.length < 2) throw new Error('human validation needs at least two submissions');

  const labelToId = new Map<string, string>();
  for (const entry of options.labels ?? []) labelToId.set(entry.label, entry.id);

  const systemIds = systemOrderIds(rows);
  const known = new Set(systemIds);

  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const answer of humanOrder) {
    const id = labelToId.get(answer) ?? answer;
    if (!known.has(id)) throw new Error(`unknown submission in the human order: ${answer}`);
    if (seen.has(id)) throw new Error(`the human order names the same submission twice: ${answer}`);
    seen.add(id);
    resolved.push(id);
  }

  const missing = systemIds.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    throw new Error(`the human order is missing ${missing.length} submission(s) of ${systemIds.length}`);
  }

  const systemRankById = new Map(systemIds.map((id, index) => [id, index + 1]));
  const humanRankById = new Map(resolved.map((id, index) => [id, index + 1]));

  const systemRanks = systemIds.map((id) => systemRankById.get(id) as number);
  const humanRanks = systemIds.map((id) => humanRankById.get(id) as number);

  let inverted = 0;
  for (let left = 0; left < systemIds.length; left += 1) {
    for (let right = left + 1; right < systemIds.length; right += 1) {
      const systemSaysLeftFirst = systemRanks[left] < systemRanks[right];
      const humanSaysLeftFirst = humanRanks[left] < humanRanks[right];
      if (systemSaysLeftFirst !== humanSaysLeftFirst) inverted += 1;
    }
  }

  const n = systemIds.length;
  return {
    submissions: n,
    spearman: spearman(systemRanks, humanRanks),
    invertedPairs: inverted,
    totalPairs: (n * (n - 1)) / 2,
    sameTopChoice: resolved[0] === systemIds[0],
  };
}
