/** Ranked-list CSV for reviewers. Pure: no database access. */

export type RankedExportRow = {
  stagesCompleted?: number;
  furthestStage?: number;
  stageTiers?: number[];
  rank: number | null;
  name: string;
  contact: string;
  passPercent: number | null;
  attemptsUsed: number;
  aiScore: number | null;
  /** Explain-your-code (spec 3), 0-100, or null when the student has not answered. */
  explainScore: number | null;
  flags: string[];
  lastSubmittedAt: Date | null;
};

export const RANKED_EXPORT_HEADER = ['Rank', 'Name', 'USN or email', 'Pass %', 'Attempts used', 'AI score', 'Explain score', 'Flags', 'Last submitted'];

/**
 * One CSV cell. Quoted when it holds a comma, quote or line break. A leading = + - @
 * gets a ' so spreadsheet apps never run student-controlled text as a formula.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function rankedListCsv(rows: RankedExportRow[]): string {
  const staged = rows.some(row => row.stageTiers?.length);
  const lines = [[...RANKED_EXPORT_HEADER, ...(staged ? ['Stages completed', 'Furthest stage', 'Stage tiers'] : [])].map(csvCell).join(',')];
  for (const row of rows) {
    lines.push([
      row.rank, row.name, row.contact, row.passPercent, row.attemptsUsed, row.aiScore, row.explainScore,
      row.flags.join('; '), row.lastSubmittedAt ? row.lastSubmittedAt.toISOString() : '',
      ...(staged ? [row.stagesCompleted ?? 0, row.furthestStage ?? 1, (row.stageTiers ?? []).join('; ')] : []),
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
