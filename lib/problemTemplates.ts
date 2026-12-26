/**
 * The kinds of challenge a company can post, and what each one allows.
 *
 * One list, read by the posting form and by every route that creates or edits a
 * challenge, so what the form offers and what the server accepts cannot drift.
 * Pure: safe to import from a client component.
 *
 * A template is enabled only when it can be graded without a model: by running
 * a real reference solution, by the company's own answer key, or (written
 * answers) by the company's own review.
 */

import { z } from 'zod';

import { CHALLENGE_LANGUAGES, type SubmissionLanguage } from './challengeLanguages';
import { DEFAULT_MAX_ATTEMPTS } from './submissionAttempts';
import { isWorkspaceKind } from './workspace';

export const TEMPLATE_KINDS = [
  'algorithm', 'sql', 'mongo', 'debugging', 'code_review', 'project_task', 'data_science', 'devops',
  'multiple_choice', 'written',
] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** How a submission is graded: against tests, a query's rows, the company's answer key, or by the company itself. */
export type TemplateGrading = 'code_tests' | 'query_result' | 'answer_key' | 'company_review';

/** The route and collection a template is stored through. */
export type TemplateFamily = 'coding' | 'sql' | 'mongodb' | 'quiz' | 'written';

export interface ProblemTemplate {
  kind: TemplateKind;
  family: TemplateFamily;
  label: string;
  /** One plain sentence shown on the template's card. */
  summary: string;
  languages: SubmissionLanguage[];
  grading: TemplateGrading;
  defaultAttempts: number;
  /** Whether a company may switch the AI assistant on. It is always off by default. */
  aiAssistedOption: boolean;
  /** Whether each student may get their own numbers (lib/seededVariants.ts). */
  seededVariants: boolean;
  /** Students begin from the company's code, which must fail at least one test. */
  startsFromCode: boolean;
  enabled: boolean;
  disabledReason: string | null;
}

const ALL_LANGUAGES: SubmissionLanguage[] = [...CHALLENGE_LANGUAGES];

export const PROBLEM_TEMPLATES: Record<TemplateKind, ProblemTemplate> = {
  algorithm: {
    kind: 'algorithm', family: 'coding', label: 'Coding problem',
    summary: 'Students write a program from scratch and we run your tests on it.',
    languages: ALL_LANGUAGES, grading: 'code_tests', defaultAttempts: DEFAULT_MAX_ATTEMPTS,
    aiAssistedOption: false, seededVariants: true, startsFromCode: false, enabled: true, disabledReason: null,
  },
  sql: {
    kind: 'sql', family: 'sql', label: 'SQL query',
    summary: 'Students write one SQL query and we compare its rows with yours.',
    languages: [], grading: 'query_result', defaultAttempts: 1,
    aiAssistedOption: false, seededVariants: false, startsFromCode: false, enabled: true, disabledReason: null,
  },
  mongo: {
    kind: 'mongo', family: 'mongodb', label: 'MongoDB query',
    summary: 'Students write one MongoDB query and we compare its documents with yours.',
    languages: [], grading: 'query_result', defaultAttempts: 1,
    aiAssistedOption: false, seededVariants: false, startsFromCode: false, enabled: true, disabledReason: null,
  },
  debugging: {
    kind: 'debugging', family: 'coding', label: 'Fix the bug',
    summary: 'Students get your broken program, find the bug and fix it.',
    languages: ALL_LANGUAGES, grading: 'code_tests', defaultAttempts: DEFAULT_MAX_ATTEMPTS,
    aiAssistedOption: true, seededVariants: false, startsFromCode: true, enabled: true, disabledReason: null,
  },
  code_review: {
    kind: 'code_review', family: 'coding', label: 'Code review',
    summary: 'Students review a program you wrote and hand back a corrected version.',
    languages: ALL_LANGUAGES, grading: 'code_tests', defaultAttempts: DEFAULT_MAX_ATTEMPTS,
    aiAssistedOption: true, seededVariants: false, startsFromCode: true, enabled: true, disabledReason: null,
  },
  project_task: {
    kind: 'project_task', family: 'coding', label: 'Project task',
    summary: 'Students change a small Python or Node project and your hidden checks run it.',
    languages: ['python', 'javascript'], grading: 'code_tests', defaultAttempts: DEFAULT_MAX_ATTEMPTS,
    aiAssistedOption: true, seededVariants: false, startsFromCode: true, enabled: true, disabledReason: null,
  },
  data_science: {
    kind: 'data_science', family: 'coding', label: 'Data science',
    summary: 'Students analyse your dataset with pandas and print the result yours printed.',
    languages: ['python'], grading: 'code_tests', defaultAttempts: DEFAULT_MAX_ATTEMPTS,
    aiAssistedOption: false, seededVariants: false, startsFromCode: false, enabled: true, disabledReason: null,
  },
  devops: {
    kind: 'devops', family: 'coding', label: 'DevOps',
    summary: 'Students repair a shell script or config file and your check script runs it.',
    languages: ['shell'], grading: 'code_tests', defaultAttempts: DEFAULT_MAX_ATTEMPTS,
    aiAssistedOption: false, seededVariants: false, startsFromCode: true, enabled: true, disabledReason: null,
  },
  multiple_choice: {
    kind: 'multiple_choice', family: 'quiz', label: 'Multiple choice',
    summary: 'Students pick one option per question and we compare it with the option you marked.',
    languages: [], grading: 'answer_key', defaultAttempts: 1,
    aiAssistedOption: false, seededVariants: false, startsFromCode: false, enabled: true, disabledReason: null,
  },
  written: {
    kind: 'written', family: 'written', label: 'Written answer',
    summary: 'Students write in their own words and you review each answer yourself.',
    languages: [], grading: 'company_review', defaultAttempts: 1,
    aiAssistedOption: false, seededVariants: false, startsFromCode: false, enabled: true, disabledReason: null,
  },
};

/** Kinds of task the form names but cannot offer, and why. */
export const UNAVAILABLE_OPTIONS = [{
  label: 'Dockerfile and container builds',
  reason: 'The sandbox has no Docker and no network, so an image cannot be built or run. Reading a Dockerfile is not running it, so it is not graded.',
}] as const;

/** The templates a student answers instead of running code. Stored as open-ended problems. */
export type AnswerKind = 'multiple_choice' | 'written';

export const ANSWER_KINDS: AnswerKind[] = ['multiple_choice', 'written'];

export function answerKindOf(problem: { templateKind?: string | null } | null | undefined): AnswerKind | null {
  return ANSWER_KINDS.find((kind) => kind === problem?.templateKind) ?? null;
}

/**
 * The templates a poster may choose from. A disabled one is never in this list.
 * `codingOnly` is the pilot's limit on mentors: the one-program coding kinds.
 */
export function availableTemplates({ codingOnly = false }: { codingOnly?: boolean } = {}): ProblemTemplate[] {
  return TEMPLATE_KINDS.map((kind) => PROBLEM_TEMPLATES[kind])
    .filter((template) => template.enabled && (!codingOnly || (template.family === 'coding' && !isWorkspaceKind(template.kind))));
}

function isTemplateKind(value: unknown): value is TemplateKind {
  return typeof value === 'string' && (TEMPLATE_KINDS as readonly string[]).includes(value);
}

interface TemplatedProblem {
  templateKind?: string | null;
  problemFormat?: string | null;
  dbType?: string | null;
}

/**
 * A stored challenge's template. One saved before templates existed is an
 * algorithm, SQL or MongoDB challenge, which are the kinds with no AI
 * assistant, so an old challenge never gains one. Null for a written challenge.
 */
export function templateOf(problem: TemplatedProblem | null | undefined): ProblemTemplate | null {
  if (!problem) return null;
  if (isTemplateKind(problem.templateKind)) return PROBLEM_TEMPLATES[problem.templateKind];
  if (problem.dbType === 'sql') return PROBLEM_TEMPLATES.sql;
  if (problem.dbType === 'mongodb') return PROBLEM_TEMPLATES.mongo;
  return problem.problemFormat === 'coding' ? PROBLEM_TEMPLATES.algorithm : null;
}

/** Whether this challenge's template lets its owner switch the AI assistant on. */
export function aiAssistedAllowed(problem: TemplatedProblem | null | undefined): boolean {
  const template = templateOf(problem);
  return Boolean(template?.enabled && template.aiAssistedOption);
}

export const AI_ROUND_NOT_ALLOWED = {
  success: false as const,
  code: 'AI_ROUND_NOT_ALLOWED',
  error: 'This kind of challenge cannot have the AI assistant.',
};

const createTemplateSchema = z.object({
  templateKind: z.enum(TEMPLATE_KINDS).optional(),
  aiRound: z.object({ enabled: z.boolean() }).strict().optional(),
});

type CreateRefusal = { ok: false; body: { success: false; code: string; error: string } };
export type CreateTemplate = { ok: true; template: ProblemTemplate | null; aiRound: { enabled: boolean } };

/**
 * The template a create request asks for, or why it is refused (always a 400).
 * `family` is what the route is about to store, never what the client says.
 */
export function resolveCreateTemplate(
  body: { templateKind?: unknown; aiRound?: unknown },
  family: TemplateFamily | 'open_ended',
): CreateTemplate | CreateRefusal {
  const refuse = (code: string, error: string): CreateRefusal => ({ ok: false, body: { success: false, code, error } });

  const parsed = createTemplateSchema.safeParse({ templateKind: body.templateKind, aiRound: body.aiRound });
  if (!parsed.success) return refuse('TEMPLATE_INVALID', 'Choose one of the listed kinds of challenge.');

  const { templateKind } = parsed.data;
  const template = templateKind
    ? PROBLEM_TEMPLATES[templateKind]
    : templateOf(family === 'sql' || family === 'mongodb' ? { dbType: family } : { problemFormat: family });
  if (template && !template.enabled) return refuse('TEMPLATE_UNAVAILABLE', 'This kind of challenge is not available yet.');
  if (template && template.family !== family) return refuse('TEMPLATE_INVALID', 'This kind of challenge does not match its content.');

  const enabled = parsed.data.aiRound?.enabled === true;
  if (enabled && !template?.aiAssistedOption) return { ok: false, body: AI_ROUND_NOT_ALLOWED };
  return { ok: true, template, aiRound: { enabled } };
}

/**
 * What is missing from a challenge that starts from the company's code, or null.
 * That the code really fails a test is checked by running it, in the route.
 */
export function startingCodeProblem(
  template: ProblemTemplate | null,
  draft: {
    enabledLanguages: string[];
    gradingMode?: string | null;
    starterCode?: unknown;
    testCases?: Array<{ hidden?: boolean }>;
    stages?: unknown;
  },
): string | null {
  if (!template?.startsFromCode) return null;
  if (draft.stages !== undefined) return 'This kind of challenge cannot have stages.';
  if (draft.gradingMode === 'function_signature') return 'This kind of challenge is checked by its input and output.';
  if (draft.enabledLanguages.length !== 1) return 'Choose one language: the code students start from is written in it.';
  const starter = (draft.starterCode as Record<string, unknown> | null | undefined)?.[draft.enabledLanguages[0]];
  if (typeof starter !== 'string' || !starter.trim()) return 'Add the code students will start from.';
  if (!(draft.testCases ?? []).some((testCase) => testCase.hidden === true)) return 'Add at least one hidden test.';
  return null;
}

export const STARTING_CODE_PASSES = 'The code students start from already passes every test, so there is nothing to fix. Add a test it fails.';
