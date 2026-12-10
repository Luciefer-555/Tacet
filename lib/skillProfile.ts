/**
 * The skill profile (spec 7): a radar a company can read in ten seconds, with
 * the work behind every point one click away.
 *
 * Four rules the whole module is built around.
 *
 * **Only graded work on TACET.** An axis is derived from the *problem* — the
 * author's tags, or facts about the problem itself — never from the skills a
 * student typed on their own account. A profile that can be written by its
 * subject is worth nothing to the company reading it.
 *
 * **Fair to the student who drew the harder variant.** A solve is scored
 * against the other solves of *that same problem*, so being handed a harder
 * seeded variant cannot lower a profile. With no cohort to compare against the
 * raw pass rate stands in, rather than an invented percentile.
 *
 * **Thin evidence says so.** Under `MIN_SOLVES_PER_AXIS` an axis carries no
 * score at all — "not enough data yet" — because two lucky solves reading as
 * mastery is the failure that would make the whole profile untrustworthy.
 *
 * **Similarity flags are not a penalty.** They never touch a number and never
 * appear on the profile; they are for a reviewer looking at one submission.
 * Hint use belongs to the student and is stripped for every other viewer.
 *
 * Pure: no database, no request. The store collects the rows, this shapes them.
 */

/** Problem skills, then the two cross-cutting axes. Order is the radar's order. */
export const SKILL_AXES = ['ai', 'security', 'sql', 'mongodb', 'rust', 'python', 'explain', 'ai_round'] as const;
export type SkillAxis = (typeof SKILL_AXES)[number];

export const AXIS_LABELS: Record<SkillAxis, string> = {
  ai: 'AI',
  security: 'Security',
  sql: 'SQL',
  mongodb: 'MongoDB',
  rust: 'Rust',
  python: 'Python',
  explain: 'Explaining code',
  ai_round: 'Working with an assistant',
};

/** The axes a problem's tags may name. The cross-cutting two are earned, not tagged. */
export const TAGGABLE_AXES: SkillAxis[] = ['ai', 'security', 'sql', 'mongodb', 'rust', 'python'];

/** Below this many solves an axis shows no score. */
export const MIN_SOLVES_PER_AXIS = 3;

export const NOT_ENOUGH_DATA = 'Not enough data yet — three solves are needed for a score.';

interface AxisProblem {
  _id?: unknown;
  skillTags?: unknown;
  language?: string | null;
  problemFormat?: string;
  promptInjection?: { enabled?: boolean } | null;
  aiRound?: { enabled?: boolean } | null;
}

/**
 * Which axes a problem is evidence for.
 *
 * The author's `skillTags` win when they are set. Otherwise the problem's own
 * facts decide: its language, and whether it is a prompt-injection or
 * AI-assisted challenge. Nothing is inferred from prose, and nothing is taken
 * from the student.
 */
export function axesForProblem(problem: AxisProblem): SkillAxis[] {
  const axes = new Set<SkillAxis>();

  const tags = Array.isArray(problem.skillTags) ? problem.skillTags : [];
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const axis = tag.trim().toLowerCase() as SkillAxis;
    if (TAGGABLE_AXES.includes(axis)) axes.add(axis);
  }

  if (axes.size === 0) {
    const language = (problem.language ?? '').trim().toLowerCase();
    if (language === 'python') axes.add('python');
    if (language === 'rust') axes.add('rust');
  }

  // These two are properties of the challenge, so they hold whatever the tags say.
  if (problem.promptInjection?.enabled === true) axes.add('security');
  if (problem.aiRound?.enabled === true) axes.add('ai');

  return [...axes].sort();
}

/**
 * Where one solve sits among the solves of its own problem, 0 to 100.
 *
 * The cohort is every graded pass rate for that problem, this student's
 * included. A solve at least as good as every other is 100. With one entry, or
 * none, there is nothing to be relative to, so the raw pass rate is used and
 * said to be what it is.
 */
export function relativeSolveScore(passRate: number, cohort: number[]): number {
  const rate = Number.isFinite(passRate) ? Math.min(Math.max(passRate, 0), 1) : 0;
  const others = cohort.filter((value) => Number.isFinite(value));

  if (others.length < 2) return Math.round(rate * 100);

  const atOrBelow = others.filter((value) => value <= rate).length;
  return Math.round((atOrBelow / others.length) * 100);
}

export interface SkillSolve {
  problemId: unknown;
  problemTitle?: string;
  submittedAt?: Date | string | null;
  /** 0..1 from grading. Null or missing means it was never graded. */
  correctnessScore?: number | null;
  /** Every graded pass rate for this problem, this student's included. */
  cohort?: number[];
  axes?: string[];
  explainScore?: number | null;
  aiRoundStage?: number | null;
  aiRoundPromptCount?: number | null;
  /** The student's own business. Never leaves profileForViewer for anyone else. */
  hintsTaken?: number | null;
  /** Read here only to be ignored; see the module comment. */
  aiFlags?: string[];
}

export interface EvidenceRow {
  problemId: string;
  title: string;
  submittedAt: Date | null;
  /** This solve's score on the axis, relative to its own problem. */
  score: number;
  /** The raw pass rate, so a student can see both. */
  passPercent: number;
  hintsTaken?: number;
}

export interface AxisView {
  axis: SkillAxis;
  label: string;
  score: number | null;
  solveCount: number;
  enoughData: boolean;
  message: string | null;
  hidden: boolean;
  evidence: EvidenceRow[];
}

export interface SkillProfile {
  axes: AxisView[];
  totalSolves: number;
  hintsTakenTotal?: number;
}

function graded(solve: SkillSolve): boolean {
  return typeof solve.correctnessScore === 'number' && Number.isFinite(solve.correctnessScore);
}

function evidenceRow(solve: SkillSolve, score: number): EvidenceRow {
  return {
    problemId: String(solve.problemId),
    title: solve.problemTitle ?? 'Untitled problem',
    submittedAt: solve.submittedAt ? new Date(solve.submittedAt) : null,
    score,
    passPercent: Math.round((solve.correctnessScore ?? 0) * 100),
    hintsTaken: solve.hintsTaken ?? 0,
  };
}

function mean(values: number[]): number {
  return Math.round(values.reduce((total, value) => total + value, 0) / values.length);
}

/**
 * Build the profile from this student's graded solves.
 *
 * Every axis is returned, including the ones with nothing behind them, so the
 * radar has a stable shape and an empty profile reads as "no evidence" rather
 * than as zero skill.
 */
export function buildSkillProfile({
  solves,
  hiddenAxes = [],
}: {
  solves: SkillSolve[];
  hiddenAxes?: string[];
}): SkillProfile {
  const gradedSolves = solves.filter(graded);
  const hidden = new Set(hiddenAxes);

  const byAxis = new Map<SkillAxis, { scores: number[]; evidence: EvidenceRow[] }>();
  for (const axis of SKILL_AXES) byAxis.set(axis, { scores: [], evidence: [] });

  for (const solve of gradedSolves) {
    const score = relativeSolveScore(solve.correctnessScore as number, solve.cohort ?? []);

    // Problem axes: the solve is evidence for each one the problem carries.
    for (const name of solve.axes ?? []) {
      const axis = name as SkillAxis;
      const bucket = byAxis.get(axis);
      if (!bucket || !TAGGABLE_AXES.includes(axis)) continue;
      bucket.scores.push(score);
      bucket.evidence.push(evidenceRow(solve, score));
    }

    // Explaining code: its own score, and only where the student wrote one.
    if (typeof solve.explainScore === 'number' && Number.isFinite(solve.explainScore)) {
      const bucket = byAxis.get('explain')!;
      bucket.scores.push(Math.round(solve.explainScore));
      bucket.evidence.push(evidenceRow(solve, Math.round(solve.explainScore)));
    }

    // The AI-assisted round: evidence once the student actually entered it.
    if (typeof solve.aiRoundStage === 'number' && solve.aiRoundStage >= 1) {
      const bucket = byAxis.get('ai_round')!;
      bucket.scores.push(score);
      bucket.evidence.push(evidenceRow(solve, score));
    }
  }

  const axes: AxisView[] = SKILL_AXES.map((axis) => {
    const bucket = byAxis.get(axis)!;
    const enoughData = bucket.scores.length >= MIN_SOLVES_PER_AXIS;
    return {
      axis,
      label: AXIS_LABELS[axis],
      score: enoughData ? mean(bucket.scores) : null,
      solveCount: bucket.scores.length,
      enoughData,
      message: enoughData ? null : NOT_ENOUGH_DATA,
      hidden: hidden.has(axis),
      evidence: bucket.evidence,
    };
  });

  return {
    axes,
    totalSolves: gradedSolves.length,
    hintsTakenTotal: gradedSolves.reduce((total, solve) => total + (solve.hintsTaken ?? 0), 0),
  };
}

/**
 * The profile as one viewer may see it.
 *
 * The student sees everything, including what they have hidden and their own
 * hint use. Everybody else — a company, the public — sees the axes that are not
 * hidden, with hint use removed field by field rather than trusted to stay out
 * of a serializer later.
 */
export function profileForViewer(profile: SkillProfile, { isOwner }: { isOwner: boolean }): SkillProfile {
  if (isOwner) return profile;

  return {
    totalSolves: profile.totalSolves,
    axes: profile.axes
      .filter((axis) => !axis.hidden)
      .map((axis) => ({
        axis: axis.axis,
        label: axis.label,
        score: axis.score,
        solveCount: axis.solveCount,
        enoughData: axis.enoughData,
        message: axis.message,
        hidden: axis.hidden,
        evidence: axis.evidence.map((row) => ({
          problemId: row.problemId,
          title: row.title,
          submittedAt: row.submittedAt,
          score: row.score,
          passPercent: row.passPercent,
        })),
      })),
  };
}

/** The student's choice of what to hide, checked against the real axes. */
export function validateHiddenAxes(input: unknown): { ok: boolean; axes: SkillAxis[]; error?: string } {
  if (!Array.isArray(input)) return { ok: false, axes: [], error: 'hiddenAxes must be an array' };

  const axes: SkillAxis[] = [];
  for (const entry of input) {
    if (typeof entry !== 'string') return { ok: false, axes: [], error: 'hiddenAxes must be axis names' };
    const axis = entry as SkillAxis;
    if (!SKILL_AXES.includes(axis)) return { ok: false, axes: [], error: `unknown axis: ${entry}` };
    if (!axes.includes(axis)) axes.push(axis);
  }
  return { ok: true, axes };
}
