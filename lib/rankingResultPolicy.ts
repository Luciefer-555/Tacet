export interface TrustedRankingResult {
  submissionId: string;
  finalScore: number;
  rationale: string;
  flags: unknown[];
}

/** Keep only model results for submissions sent in this problem's ranking batch. */
export function filterRankingResults(results: unknown, eligibleIds: Iterable<string>): TrustedRankingResult[] {
  const allowed = new Set(eligibleIds);
  if (!Array.isArray(results)) return [];
  return results
    .filter((result): result is Record<string, unknown> => Boolean(result) && typeof result === 'object')
    .filter((result) => allowed.has(String(result.submissionId)) &&
      typeof result.finalScore === 'number' && Number.isFinite(result.finalScore) &&
      result.finalScore >= 0 && result.finalScore <= 100)
    .map((result) => ({
      submissionId: String(result.submissionId),
      finalScore: result.finalScore as number,
      rationale: typeof result.rationale === 'string' ? result.rationale.slice(0, 4000) : '',
      flags: Array.isArray(result.flags)
        ? result.flags.filter((flag): flag is string => typeof flag === 'string').slice(0, 20).map((flag) => flag.slice(0, 160))
        : [],
    }))
    .sort((a, b) => b.finalScore - a.finalScore);
}
