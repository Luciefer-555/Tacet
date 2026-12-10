/**
 * Pilot instrumentation (Phase A step 4).
 *
 * The question this answers is "is the pilot working", not "who did what". So
 * every value here is a count, a percentage or a duration in seconds, and the
 * shaping is a pure function that never sees a student row: the route counts in
 * the database and hands the counts in. That is the privacy property, enforced
 * by construction rather than by remembering to strip fields.
 *
 * Definitions, because the numbers are meaningless without them:
 *  - **started**: one student unlocked one challenge (`ProblemUnlock`). A
 *    student who opens the same challenge twice is one start.
 *  - **submitted**: one stored `Submission` that is not a Run-only trial.
 *  - **queue wait**: how long a `RankJob` took from `createdAt` to
 *    `finishedAt`. It covers the whole AI pass, including the waiting the
 *    40-calls-a-minute limit forces, which is what a student experiences.
 */

import { CORRECTNESS_TIERS, tierLabel } from '@/lib/correctnessTier';

export interface TierCount {
  tier: number | null;
  count: number;
}

export interface JobDuration {
  createdAt: Date | string | number;
  finishedAt: Date | string | number | null;
}

export interface CompanyProblemCount {
  companyId: string | null | undefined;
  problems: number;
}

export interface PilotMetricsInput {
  challengesStarted: number;
  challengesSubmitted: number;
  tierCounts: TierCount[];
  jobs: JobDuration[];
  failedJobs: number;
  failedSubmissions: number;
  queuedSubmissions: number;
  problemsPerCompany: CompanyProblemCount[];
}

export interface TierDistributionRow {
  tier: number;
  label: string;
  count: number;
}

export interface QueueWaitSummary {
  finishedJobs: number;
  unfinishedJobs: number;
  medianSeconds: number;
  p90Seconds: number;
  slowestSeconds: number;
}

export interface RepeatCompanySummary {
  companiesWithChallenges: number;
  repeatCompanies: number;
  mostChallengesByOneCompany: number;
}

export interface PilotMetrics {
  challengesStarted: number;
  challengesSubmitted: number;
  submissionRatePercent: number;
  untieredSubmissions: number;
  tierDistribution: TierDistributionRow[];
  ranking: QueueWaitSummary & {
    failedJobs: number;
    failedSubmissions: number;
    queuedSubmissions: number;
  };
  companies: RepeatCompanySummary;
}

function whole(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

function count(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Every tier, in the ranked order, with the count for each. A tier nobody
 * reached is reported as 0 rather than being left out, because an absent
 * bucket reads as "no data" when it means "nobody passed".
 */
export function tierDistribution(rows: TierCount[]): TierDistributionRow[] {
  const counts = new Map<number, number>();
  for (const row of rows) {
    if (typeof row?.tier !== 'number') continue;
    counts.set(row.tier, (counts.get(row.tier) ?? 0) + count(row.count));
  }

  return CORRECTNESS_TIERS.map((tier) => ({
    tier: tier.rank,
    label: tierLabel(tier.rank),
    count: counts.get(tier.rank) ?? 0,
  }));
}

/** Submissions the sandbox has not tiered yet — queued, failed or pre-tier rows. */
export function untieredCount(rows: TierCount[]): number {
  return rows.reduce((sum, row) => (typeof row?.tier === 'number' ? sum : sum + count(row?.count)), 0);
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  // Nearest-rank: the smallest value at or above the requested fraction.
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index];
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * How long the AI pass takes, from the finished jobs only. A job still running
 * has no duration, so counting it as fast would flatter the number; it is
 * reported separately instead.
 */
export function queueWaitSummary(jobs: JobDuration[]): QueueWaitSummary {
  const durations: number[] = [];
  let unfinished = 0;

  for (const job of jobs) {
    if (job?.finishedAt == null) {
      unfinished += 1;
      continue;
    }
    const started = new Date(job.createdAt).getTime();
    const finished = new Date(job.finishedAt).getTime();
    if (!Number.isFinite(started) || !Number.isFinite(finished) || finished < started) {
      unfinished += 1;
      continue;
    }
    durations.push((finished - started) / 1000);
  }

  durations.sort((a, b) => a - b);

  return {
    finishedJobs: durations.length,
    unfinishedJobs: unfinished,
    medianSeconds: whole(median(durations)),
    p90Seconds: whole(percentile(durations, 0.9)),
    slowestSeconds: whole(durations.length === 0 ? 0 : durations[durations.length - 1]),
  };
}

/**
 * Repeat use, as a count of companies. The company ids go in and only numbers
 * come out: which company came back is a separate question from whether any did,
 * and this endpoint answers only the second.
 */
export function repeatCompanyUse(rows: CompanyProblemCount[]): RepeatCompanySummary {
  const perCompany = new Map<string, number>();
  for (const row of rows) {
    const id = typeof row?.companyId === 'string' ? row.companyId.trim() : '';
    if (!id) continue;
    perCompany.set(id, (perCompany.get(id) ?? 0) + count(row.problems));
  }

  const totals = [...perCompany.values()].filter((total) => total > 0);

  return {
    companiesWithChallenges: totals.length,
    repeatCompanies: totals.filter((total) => total >= 2).length,
    mostChallengesByOneCompany: totals.length === 0 ? 0 : Math.max(...totals),
  };
}

export function buildPilotMetrics(input: PilotMetricsInput): PilotMetrics {
  const started = count(input.challengesStarted);
  const submitted = count(input.challengesSubmitted);

  return {
    challengesStarted: started,
    challengesSubmitted: submitted,
    submissionRatePercent: started === 0 ? 0 : whole((submitted / started) * 100),
    untieredSubmissions: untieredCount(input.tierCounts ?? []),
    tierDistribution: tierDistribution(input.tierCounts ?? []),
    ranking: {
      ...queueWaitSummary(input.jobs ?? []),
      failedJobs: count(input.failedJobs),
      failedSubmissions: count(input.failedSubmissions),
      queuedSubmissions: count(input.queuedSubmissions),
    },
    companies: repeatCompanyUse(input.problemsPerCompany ?? []),
  };
}

/** The shape an untouched pilot returns: the same keys, all zero. */
export function emptyPilotMetrics(): PilotMetrics {
  return buildPilotMetrics({
    challengesStarted: 0,
    challengesSubmitted: 0,
    tierCounts: [],
    jobs: [],
    failedJobs: 0,
    failedSubmissions: 0,
    queuedSubmissions: 0,
    problemsPerCompany: [],
  });
}

/**
 * Every number in the payload, flattened. The tests use it to assert that an
 * empty pilot is all zeros and that nothing non-numeric slipped in.
 */
export function leafNumbers(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (Array.isArray(value)) return value.flatMap((entry) => leafNumbers(entry));
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap((entry) => leafNumbers(entry));
  }
  return [];
}
