/**
 * Student portfolio: a downloadable, ready-to-push git repository of the
 * solutions a student has explicitly opted in.
 *
 * Download-only by design. Nothing here, and nothing in the portfolio routes,
 * contacts an outside service: a solution leaves the server only inside the zip
 * the student themselves asked for. One-click GitHub push is post-pilot and
 * would need a short-lived OAuth token that is never stored (see D-36).
 *
 * The README is written in our own words. A problem statement belongs to whoever
 * authored it, and hidden test cases are answer-key material (AGENTS rule 4), so
 * neither is ever copied into the archive.
 *
 * Pure: no database, no file system, no network.
 */

import { createZip, type ZipEntry } from './zipWriter';

/** How many solutions one export may carry. Keeps a download bounded. */
export const PORTFOLIO_MAX_ITEMS = 25;

export { PORTFOLIO_HEADLINE_MAX } from './portfolioLimits';

export interface PortfolioSettings {
  enabled: boolean;
  headline?: string;
  includedSubmissionIds: string[];
}

export interface PortfolioOwner {
  username: string;
  headline?: string;
  profileId: string;
}

export interface PortfolioProblem {
  _id?: unknown;
  title?: string | null;
  difficulty?: string | null;
  problemFormat?: string | null;
}

/** The only submission fields the portfolio ever reads. */
export interface PortfolioSubmission {
  _id: unknown;
  code?: string | null;
  language?: string | null;
  /** Fraction of tests passed, 0-1, as the submission stores it. */
  correctnessScore?: number | null;
  attemptsUsed?: number | null;
  submittedAt?: Date | string | null;
  runOnly?: boolean | null;
  problem?: PortfolioProblem | null;
  /** Present on real documents; deliberately never read. */
  testResults?: unknown;
  slug?: string;
}

const LANGUAGE_FILES: Record<string, string> = {
  python: 'solution.py',
  java: 'Solution.java',
  c: 'solution.c',
  cpp: 'solution.cpp',
  rust: 'solution.rs',
  javascript: 'solution.js',
  typescript: 'solution.ts',
  go: 'solution.go',
  csharp: 'Program.cs',
};

/** A graded coding attempt with code of its own is the only thing worth showing. */
export function eligibleForPortfolio(submission: PortfolioSubmission): boolean {
  if (!submission) return false;
  if (submission.runOnly === true) return false;
  if (typeof submission.code !== 'string' || submission.code.trim().length === 0) return false;
  if (typeof submission.correctnessScore !== 'number') return false;
  return true;
}

/**
 * The opt-in gate. Returns submissions ONLY when the student has switched the
 * portfolio on AND named that submission. An empty list means an empty export.
 */
export function selectPortfolioItems(
  settings: Pick<PortfolioSettings, 'enabled' | 'includedSubmissionIds'>,
  submissions: PortfolioSubmission[]
): PortfolioSubmission[] {
  if (!settings || settings.enabled !== true) return [];
  const wanted = new Set((settings.includedSubmissionIds ?? []).map((id) => String(id)));
  if (wanted.size === 0) return [];
  return submissions
    .filter((submission) => wanted.has(String(submission._id)) && eligibleForPortfolio(submission))
    .slice(0, PORTFOLIO_MAX_ITEMS);
}

/** Lowercase, hyphenated, ASCII-only folder name. Never empty. */
export function slugify(value: string): string {
  const slug = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug.length > 0 ? slug : 'solution';
}

export function solutionFileName(slug: string, language: string | null | undefined): string {
  const file = LANGUAGE_FILES[String(language ?? '')] ?? 'solution.txt';
  return `${slug}/${file}`;
}

/**
 * One markdown table cell. A challenge title is the mentor's text and may hold a
 * pipe or a bracket, either of which would break the row or the link it sits in.
 */
export function markdownCell(value: string): string {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\\|[\]])/g, '\\$1');
}

/** Stored scores are fractions; people read percentages. */
export function passPercent(score: number): number {
  return Math.round(score * 100);
}

function isoDay(value: Date | string | null | undefined): string {
  if (!value) return 'unknown date';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? 'unknown date' : date.toISOString().slice(0, 10);
}

/** Our own summary of a solved challenge. The problem's own text is not ours to ship. */
export function portfolioReadme(
  owner: Pick<PortfolioOwner, 'username' | 'headline'>,
  items: Array<PortfolioSubmission & { slug?: string }>
): string {
  const lines: string[] = [];
  lines.push(`# ${owner.username} — solved challenges`);
  lines.push('');
  if (owner.headline && owner.headline.trim().length > 0) {
    lines.push(owner.headline.trim());
    lines.push('');
  }
  lines.push('Solutions this student chose to publish, each graded on TACET against the');
  lines.push('challenge author\'s test cases. One folder per challenge.');
  lines.push('');
  lines.push('| Challenge | Difficulty | Language | Tests passed | Tries | Solved on |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const item of items) {
    const slug = item.slug ?? slugify(item.problem?.title ?? 'solution');
    const title = markdownCell(item.problem?.title ?? 'Untitled challenge');
    const score = typeof item.correctnessScore === 'number' ? `${passPercent(item.correctnessScore)}%` : '—';
    const tries = typeof item.attemptsUsed === 'number' && item.attemptsUsed > 0 ? String(item.attemptsUsed) : '1';
    lines.push(
      `| [${title}](${slug}/) | ${markdownCell(item.problem?.difficulty ?? '—')} | ${markdownCell(item.language ?? '—')} | ${score} | ${tries} | ${isoDay(item.submittedAt)} |`
    );
  }
  lines.push('');
  lines.push('Exported from TACET. The challenge text itself is not included: each folder');
  lines.push('holds only the code this student wrote.');
  lines.push('');
  return lines.join('\n');
}

export function portfolioGitignore(): string {
  return [
    '# Build output and local tooling, so a push carries source only.',
    'node_modules/',
    '__pycache__/',
    '*.pyc',
    'target/',
    '*.class',
    '*.o',
    '*.out',
    '*.exe',
    '.venv/',
    '.DS_Store',
    '.idea/',
    '.vscode/',
    '',
  ].join('\n');
}

export interface PortfolioRepo {
  fileName: string;
  zip: Buffer | null;
  itemCount: number;
}

/**
 * Build the download. `zip` is null when the student has opted nothing in, so a
 * route can answer with an error instead of handing over an empty archive.
 */
export function buildPortfolioRepo(
  owner: PortfolioOwner,
  settings: Pick<PortfolioSettings, 'enabled' | 'includedSubmissionIds'>,
  submissions: PortfolioSubmission[]
): PortfolioRepo {
  const picked = selectPortfolioItems(settings, submissions);
  const handle = slugify(owner.profileId.replace(/^[a-z]+@/i, '') || owner.username);
  const fileName = `tacet-portfolio-${handle}.zip`;

  if (picked.length === 0) {
    return { fileName, zip: null, itemCount: 0 };
  }

  // Two challenges can share a title; a counter keeps folder names unique.
  const used = new Set<string>();
  const items = picked.map((submission) => {
    let slug = slugify(submission.problem?.title ?? 'solution');
    let suffix = 2;
    while (used.has(slug)) {
      slug = `${slugify(submission.problem?.title ?? 'solution')}-${suffix}`;
      suffix += 1;
    }
    used.add(slug);
    return { ...submission, slug };
  });

  const entries: ZipEntry[] = [
    { path: 'README.md', content: portfolioReadme(owner, items) },
    { path: '.gitignore', content: portfolioGitignore() },
  ];
  for (const item of items) {
    entries.push({ path: solutionFileName(item.slug, item.language), content: item.code ?? '' });
  }

  return { fileName, zip: createZip(entries), itemCount: items.length };
}
