/**
 * The three-step posting form without its React: what a title suggests, what is
 * still missing, the plain-words summary, what the student preview shows and
 * the request that is sent. The routes check everything again.
 *
 * Pure: safe to import from a client component.
 */

import { CHALLENGE_LANGUAGE_LABELS, type SubmissionLanguage } from './challengeLanguages';
import { bundleFiles, editedFilesError, editsFiles, isWorkspaceKind, workspaceFilesError, type WorkspaceFile } from './workspace';
import { toLocalInput } from './challengeSchedule';
import { quizDraftSchema, type QuizQuestion } from './multipleChoice';
import { rubricSchema } from './writtenAnswer';
import { PROBLEM_TEMPLATES, startingCodeProblem, type ProblemTemplate, type TemplateKind } from './problemTemplates';
import { DEFAULT_MAX_ATTEMPTS, MAX_ATTEMPTS_CEILING } from './submissionAttempts';

export interface DraftTest { input: string; expectedOutput: string; hidden: boolean }
export interface DraftFunctionTest { inputsJson: string; expectedOutput: string; hidden: boolean }

/** A file students edit: what they start with, and what it holds in the poster's solution. */
export interface DraftFile { path: string; content: string; solution: string }

/** `correct` is -1 until the poster marks an option. */
export interface DraftQuestion { prompt: string; options: string[]; correct: number }

export interface PostingDraft {
  title: string;
  description: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  kind: TemplateKind;
  language: SubmissionLanguage;
  /** Languages allowed besides `language`. */
  otherLanguages: SubmissionLanguage[];
  starterCode: string;
  tests: DraftTest[];
  referenceSolution: string;
  referenceLanguage: string;
  /** Java only: the tests call a method instead of running a whole program. */
  functionGrading: boolean;
  functionName: string;
  returnType: string;
  parameters: Array<{ name: string; type: string }>;
  functionTests: DraftFunctionTest[];
  schemaDefinition: string;
  referenceQuery: string;
  rowOrderMatters: boolean;
  /** Multiple choice only. */
  questions: DraftQuestion[];
  /** Written answer only: what the company reviews answers against. Never shown to students. */
  rubric: string;
  /** Project task and DevOps only. */
  files: DraftFile[];
  /** Project task, DevOps and data science: files students only read, a dataset among them. */
  dataFiles: WorkspaceFile[];
  aiAssistant: boolean;
  audience: 'open' | 'colleges';
  collegeIds: string[];
  /** `datetime-local` values in the poster's own time zone. Empty means now, and never. */
  opensAt: string;
  closesAt: string;
  attempts: string;
  /** Minutes. Mentors only. Empty means no limit. */
  timeLimit: string;
}

/** Who is posting. */
export interface PosterContext {
  isMentor: boolean;
}

export const newQuestion = (): DraftQuestion => ({ prompt: '', options: ['', ''], correct: -1 });

/** A challenge closes this long after it is started, unless the poster changes or clears the date. */
const DEFAULT_OPEN_DAYS = 14;

export function newDraft(now = new Date()): PostingDraft {
  // By the calendar, so a clock change on the way does not move the hour.
  const closes = new Date(now);
  closes.setDate(closes.getDate() + DEFAULT_OPEN_DAYS);
  return {
    title: '', description: '', difficulty: 'Medium', kind: 'algorithm',
    language: 'python', otherLanguages: [], starterCode: '',
    tests: [{ input: '', expectedOutput: '', hidden: false }, { input: '', expectedOutput: '', hidden: true }],
    referenceSolution: '', referenceLanguage: 'python',
    functionGrading: false, functionName: 'solve', returnType: 'int', parameters: [{ name: 'n', type: 'int' }],
    functionTests: [{ inputsJson: '{"n": 1}', expectedOutput: '1', hidden: false }],
    schemaDefinition: '', referenceQuery: '', rowOrderMatters: false, questions: [newQuestion()], rubric: '',
    files: [{ path: '', content: '', solution: '' }], dataFiles: [],
    aiAssistant: false, audience: 'open', collegeIds: [], opensAt: '', closesAt: toLocalInput(closes),
    attempts: String(DEFAULT_MAX_ATTEMPTS), timeLimit: '',
  };
}

// Whole words only, checked in this order: "Slow MongoDB query" is a MongoDB challenge.
const KEYWORDS: Array<[TemplateKind, string[]]> = [
  ['mongo', ['mongo', 'mongodb']],
  ['sql', ['sql', 'query', 'postgres', 'postgresql', 'mysql', 'sqlite']],
  ['code_review', ['review']],
  ['debugging', ['fix', 'bug', 'bugs', 'debug', 'debugging', 'broken', 'failing']],
];

/** The template a title points at, out of those this poster may use, or null. */
export function suggestTemplate(title: string, templates: ProblemTemplate[]): TemplateKind | null {
  const words = new Set(title.toLowerCase().split(/[^a-z0-9]+/));
  const match = KEYWORDS.find(([, keywords]) => keywords.some((keyword) => words.has(keyword)));
  return match && templates.some((template) => template.kind === match[0]) ? match[0] : null;
}

/** The draft with another template, without anything that template has no place for. */
export function chooseTemplate(draft: PostingDraft, kind: TemplateKind): PostingDraft {
  if (draft.kind === kind) return draft;
  const template = PROBLEM_TEMPLATES[kind];
  // A template with its own languages starts in one of them.
  const keeps = template.family !== 'coding' || template.languages.includes(draft.language);
  return {
    ...draft,
    kind,
    ...(keeps ? {} : { language: template.languages[0], referenceLanguage: template.languages[0], otherLanguages: [] }),
    // A ticked language the new template does not offer has no checkbox to untick.
    ...(keeps && template.family === 'coding' ? { otherLanguages: draft.otherLanguages.filter((language) => template.languages.includes(language)) } : {}),
    // Off by default, for every template, every time.
    aiAssistant: false,
    schemaDefinition: '',
    referenceQuery: '',
    ...(template.startsFromCode ? { otherLanguages: [], functionGrading: false } : {}),
  };
}

/**
 * The draft with a new title and the template that title suggests. The caller
 * stops using this once the poster has picked a template. It also never changes
 * the template of a draft with work in it, because that would throw work away.
 */
export function retitle(draft: PostingDraft, title: string, templates: ProblemTemplate[]): PostingDraft {
  const started = [draft.schemaDefinition, draft.referenceQuery, draft.referenceSolution, draft.starterCode]
    .concat(draft.tests.flatMap((testCase) => [testCase.input, testCase.expectedOutput]))
    .concat(draft.questions.flatMap((question) => [question.prompt, ...question.options]), draft.rubric)
    .concat(draft.files.flatMap((file) => [file.path, file.content, file.solution]), draft.dataFiles.flatMap((file) => [file.path, file.content]))
    .some((text) => text.trim() !== '');
  if (started) return { ...draft, title };
  // No match goes back to the plain coding problem: "Fix" may become "Fixture".
  return { ...chooseTemplate(draft, suggestTemplate(title, templates) ?? 'algorithm'), title };
}

export function draftLanguages(draft: PostingDraft): SubmissionLanguage[] {
  if (draft.functionGrading) return ['java'];
  return [draft.language, ...draft.otherLanguages.filter((language) => language !== draft.language)];
}

/** The language the reference solution is written in: one the challenge allows. */
export function draftReferenceLanguage(draft: PostingDraft): string {
  const languages: string[] = draftLanguages(draft);
  return languages.includes(draft.referenceLanguage) ? draft.referenceLanguage : languages[0];
}

function parseFunctionTest(test: DraftFunctionTest, index: number) {
  let inputs: unknown;
  try {
    inputs = JSON.parse(test.inputsJson);
  } catch {
    inputs = null;
  }
  if (typeof inputs !== 'object' || inputs === null || Array.isArray(inputs)) {
    throw new Error(`Test ${index + 1}: write the inputs like {"n": 1}.`);
  }
  let expectedOutput: unknown = test.expectedOutput;
  try {
    expectedOutput = JSON.parse(test.expectedOutput);
  } catch {
    // Plain text is a valid expected answer.
  }
  return { inputs: inputs as Record<string, unknown>, expectedOutput, hidden: test.hidden };
}

/** The tests as the routes take them. Throws a message for the poster when they cannot be read. */
export function buildTests(draft: PostingDraft): Record<string, unknown> {
  if (draft.functionGrading) {
    return {
      gradingMode: 'function_signature',
      functionName: draft.functionName.trim(),
      returnType: draft.returnType,
      parameters: draft.parameters.map(({ name, type }) => ({ name: name.trim(), type })),
      functionTestCases: draft.functionTests.map(parseFunctionTest),
    };
  }
  if (isWorkspaceKind(draft.kind)) {
    // What a case prints is recorded from the solution, so none is typed. Data
    // science may need no input at all, so its first case always counts.
    const cases = draft.tests.filter((testCase, index) => testCase.input.trim() || (draft.kind === 'data_science' && index === 0))
      .map(({ input, hidden }) => ({ input, expectedOutput: '', hidden: draft.kind === 'data_science' || hidden }));
    if (cases.length === 0) throw new Error('Add at least one check.');
    return { gradingMode: 'stdin_stdout', testCases: cases };
  }
  const testCases = draft.tests.filter((testCase) => testCase.input.trim() || testCase.expectedOutput.trim());
  if (testCases.length === 0) throw new Error('Add at least one test.');
  return { gradingMode: 'stdin_stdout', testCases };
}

const namedFiles = (draft: PostingDraft) => draft.files.filter((file) => file.path.trim());

/** The poster's solution: one program, or for a multi-file task every edited file. */
export function solutionOf(draft: PostingDraft): string {
  return editsFiles(draft.kind)
    ? bundleFiles(namedFiles(draft).map((file) => ({ path: file.path.trim(), content: file.solution })))
    : draft.referenceSolution;
}

const readOnlyFiles = (draft: PostingDraft): WorkspaceFile[] => draft.dataFiles.filter((file) => file.path.trim()).map((file) => ({ path: file.path.trim(), content: file.content }));

/** The request that checks the solution without publishing. */
export function buildVerifyRequest(draft: PostingDraft): Record<string, unknown> {
  return {
    ...buildTests(draft),
    referenceSolution: solutionOf(draft),
    referenceLanguage: draftReferenceLanguage(draft),
    ...(isWorkspaceKind(draft.kind) ? { templateKind: draft.kind, starterCode: starterCodeOf(draft) ?? {}, dataFiles: readOnlyFiles(draft) } : {}),
  };
}

/** What is wrong with a multi-file draft's files, or null. */
function filesProblem(draft: PostingDraft): string | null {
  if (!isWorkspaceKind(draft.kind)) return null;
  const readOnly = readOnlyFiles(draft);
  if (!editsFiles(draft.kind)) return readOnly.length ? workspaceFilesError(readOnly) : 'Add the dataset students analyse.';
  const edited = namedFiles(draft).map((file) => ({ path: file.path.trim(), content: file.content }));
  if (!edited.length) return 'Name the files students edit.';
  if (readOnly.some((file) => edited.some((other) => other.path === file.path))) return 'A file cannot be both edited by students and read only.';
  return editedFilesError(edited) ?? workspaceFilesError(readOnly);
}

/** What the reference solution was checked against. A change to any of it needs a new check. */
export function verifySignature(draft: PostingDraft): string | null {
  if (PROBLEM_TEMPLATES[draft.kind].family !== 'coding') return null;
  try {
    return JSON.stringify(buildVerifyRequest(draft));
  } catch {
    return null;
  }
}

function starterCodeOf(draft: PostingDraft): Record<string, string> | undefined {
  if (draft.functionGrading) {
    const parameters = draft.parameters.map(({ name, type }) => `${type} ${name.trim()}`).join(', ');
    return { java: `class Solution {\n    public ${draft.returnType} ${draft.functionName.trim()}(${parameters}) {\n        // Write your solution here\n    }\n}\n` };
  }
  if (editsFiles(draft.kind)) {
    const files = namedFiles(draft).map((file) => ({ path: file.path.trim(), content: file.content }));
    return files.length ? { [draft.language]: bundleFiles(files) } : undefined;
  }
  return draft.starterCode.trim() ? { [draft.language]: draft.starterCode } : undefined;
}

/** What step 1 still needs, or null. `verified` is whether the reference solution passed the current tests. */
export function detailsProblem(draft: PostingDraft, verified: boolean): string | null {
  const template = PROBLEM_TEMPLATES[draft.kind];
  if (!draft.title.trim()) return 'Add a title.';
  if (!draft.description.trim()) return 'Add a description.';
  if (template.family === 'quiz') {
    const parsed = quizDraftSchema.safeParse(draft.questions);
    return parsed.success ? null : parsed.error.issues[0]?.message ?? 'Check your questions.';
  }
  if (template.family === 'written') {
    const parsed = rubricSchema.safeParse(draft.rubric);
    return parsed.success ? null : parsed.error.issues[0]?.message ?? 'Check your rubric.';
  }
  if (template.family !== 'coding') {
    if (!draft.schemaDefinition.trim()) return 'Add the data students will query.';
    return draft.referenceQuery.trim() ? null : 'Add the query that gives the right answer.';
  }
  const files = filesProblem(draft);
  if (files) return files;
  let tests;
  try {
    tests = buildTests(draft);
  } catch (error) {
    return error instanceof Error ? error.message : 'Check your tests.';
  }
  const starting = startingCodeProblem(template, {
    enabledLanguages: draftLanguages(draft),
    gradingMode: String(tests.gradingMode),
    starterCode: starterCodeOf(draft),
    testCases: tests.testCases as DraftTest[] | undefined,
  });
  if (starting) return starting;
  return verified ? null : 'Check your own solution. It has to pass every test.';
}

const isWholeNumber = (value: string, min: number, max: number) =>
  /^\d+$/.test(value.trim()) && Number(value) >= min && Number(value) <= max;

/** What step 2 still needs, or null. */
export function scheduleProblem(draft: PostingDraft, poster: PosterContext, now = Date.now()): string | null {
  const template = PROBLEM_TEMPLATES[draft.kind];
  if (!poster.isMentor && draft.audience === 'colleges' && draft.collegeIds.length === 0) return 'Choose at least one college, or open it to all.';
  const opensAt = draft.opensAt ? new Date(draft.opensAt).getTime() : null;
  const closesAt = draft.closesAt ? new Date(draft.closesAt).getTime() : null;
  if (closesAt !== null && closesAt <= now) return 'The closing time is in the past.';
  if (opensAt !== null && closesAt !== null && closesAt <= opensAt) return 'The closing time must be after the opening time.';
  if (template.family !== 'coding') return null;
  if (!isWholeNumber(draft.attempts, 1, MAX_ATTEMPTS_CEILING)) return `Attempts must be a whole number from 1 to ${MAX_ATTEMPTS_CEILING}.`;
  if (poster.isMentor && draft.timeLimit.trim() && !isWholeNumber(draft.timeLimit, 1, 24 * 60)) return 'The time limit must be a whole number of minutes, at least 1.';
  return null;
}

/** The request that publishes this draft. */
export function buildCreateRequest(draft: PostingDraft, poster: PosterContext): { url: string; body: Record<string, unknown> } {
  const template = PROBLEM_TEMPLATES[draft.kind];
  // Open to all names no college: any student with the link can open it.
  const collegeIds = !poster.isMentor && draft.audience === 'colleges' ? draft.collegeIds : undefined;
  const shared = {
    templateKind: draft.kind,
    title: draft.title.trim(),
    description: draft.description.trim(),
    difficulty: draft.difficulty,
    ...(collegeIds ? { collegeIds } : {}),
    ...(draft.opensAt ? { opensAt: new Date(draft.opensAt).toISOString() } : {}),
    ...(draft.closesAt ? { closesAt: new Date(draft.closesAt).toISOString() } : {}),
  };
  if (template.family === 'quiz') {
    return { url: '/api/problems/create', body: { ...shared, problemFormat: 'open_ended', questions: draft.questions } };
  }
  if (template.family === 'written') {
    return { url: '/api/problems/create', body: { ...shared, problemFormat: 'open_ended', rubric: draft.rubric.trim() } };
  }
  if (template.family !== 'coding') {
    return {
      url: '/api/db-problems/create',
      body: {
        ...shared,
        dbType: template.family,
        schemaDefinition: draft.schemaDefinition.trim(),
        referenceQuery: draft.referenceQuery.trim(),
        resultComparisonMode: draft.rowOrderMatters ? 'ordered' : 'unordered',
      },
    };
  }
  const languages = draftLanguages(draft);
  const starterCode = starterCodeOf(draft);
  return {
    url: '/api/problems/create',
    body: {
      ...shared,
      problemFormat: 'coding',
      language: languages[0],
      enabledLanguages: languages,
      maxAttempts: Number(draft.attempts),
      ...buildTests(draft),
      referenceSolution: solutionOf(draft),
      referenceLanguage: draftReferenceLanguage(draft),
      ...(isWorkspaceKind(draft.kind) ? { dataFiles: readOnlyFiles(draft) } : {}),
      ...(starterCode ? { starterCode } : {}),
      ...(poster.isMentor && draft.timeLimit.trim() ? { timeLimit: Number(draft.timeLimit) } : {}),
      ...(template.aiAssistedOption && draft.aiAssistant ? { aiRound: { enabled: true } } : {}),
    },
  };
}

/** "Python 3.8+" is a version. A summary says "Python". */
const plainLanguage = (language: SubmissionLanguage) => CHALLENGE_LANGUAGE_LABELS[language].split(' ')[0];

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The review step's summary, one short sentence per line. */
export function summaryLines(draft: PostingDraft, poster: PosterContext): string[] {
  const template = PROBLEM_TEMPLATES[draft.kind];
  const lines: string[] = [];

  if (template.family === 'coding') {
    const languages = draftLanguages(draft).map(plainLanguage).join(' or ');
    const tests: Array<{ hidden: boolean }> = draft.functionGrading
      ? draft.functionTests
      : draft.tests.filter((testCase) => testCase.input.trim() || testCase.expectedOutput.trim());
    const hidden = tests.filter((testCase) => testCase.hidden).length;
    const work = draft.kind === 'debugging' ? `fix your ${languages} program`
      : draft.kind === 'code_review' ? `review your ${languages} program and hand back a corrected version`
        : `write ${languages}`;
    if (draft.kind === 'data_science') {
      lines.push('Students analyse your dataset in Python, we compare what they print with what your solution printed, AI ranks the results.');
    } else if (editsFiles(draft.kind)) {
      const count = draft.tests.filter((testCase) => testCase.input.trim()).length;
      const secret = draft.tests.filter((testCase) => testCase.input.trim() && testCase.hidden).length;
      lines.push(`Students change your ${languages} files, we run your ${plural(count, 'check')}${secret ? ` (${secret} hidden)` : ''}, AI ranks the results.`);
    } else {
      lines.push(`Students ${work}, we run your ${plural(tests.length, 'test')}${hidden ? ` (${hidden} hidden)` : ''}, AI ranks the results.`);
    }
  } else if (template.family === 'quiz') {
    lines.push(`Students answer ${plural(draft.questions.length, 'question')}, and we mark them against the options you chose.`);
  } else if (template.family === 'written') {
    lines.push('Students write their answer, and you review each one yourself. Nothing marks it for you.');
  } else {
    const what = draft.kind === 'sql' ? 'SQL query, we compare its rows' : 'MongoDB query, we compare its documents';
    lines.push(`Students write one ${what} with yours, and you see who got it right.`);
  }

  if (poster.isMentor) lines.push('Students of your college can open it with your link.');
  else if (draft.audience === 'colleges') lines.push(`Only students of ${plural(draft.collegeIds.length, 'college')} you chose can take part.`);
  else lines.push('Any student with your link can take part.');

  const at = (value: string) => new Date(value).toLocaleString();
  lines.push(`It opens ${draft.opensAt ? `on ${at(draft.opensAt)}` : 'as soon as you publish'} and ${draft.closesAt ? `closes on ${at(draft.closesAt)}` : 'has no closing date'}.`);

  if (template.family !== 'coding') lines.push('Each student can submit once.');
  else if (poster.isMentor && draft.timeLimit.trim()) lines.push(`Each student has ${plural(Number(draft.timeLimit), 'minute')} and one attempt.`);
  else lines.push(`Each student has ${plural(Number(draft.attempts), 'attempt')}, and the best one counts.`);

  if (template.aiAssistedOption) {
    lines.push(draft.aiAssistant
      ? 'The AI assistant is on. You will see every question a student asks it.'
      : 'The AI assistant is off.');
  }
  return lines;
}

export interface StudentPreviewData {
  title: string;
  description: string;
  difficulty: string;
  languages: SubmissionLanguage[];
  starterCode: Record<string, string>;
  /** The files of a project or DevOps task, as students start with them. */
  files: WorkspaceFile[];
  /** Read-only files and datasets. */
  dataFiles: WorkspaceFile[];
  testCases: Array<{ input: string; expectedOutput: string }>;
  dbType: 'sql' | 'mongodb' | null;
  schemaDefinition: string;
  /** Multiple choice: the questions without the marked options. */
  quiz: QuizQuestion[];
  /** A written answer: students get a text box. */
  written: boolean;
  aiAssistant: boolean;
}

/** What a student will be shown. Hidden tests, the solution and the answer query are left out here. */
export function previewOf(draft: PostingDraft): StudentPreviewData {
  const template = PROBLEM_TEMPLATES[draft.kind];
  const isCoding = template.family === 'coding';
  return {
    title: draft.title.trim(),
    description: draft.description.trim(),
    difficulty: draft.difficulty,
    languages: isCoding ? draftLanguages(draft) : [],
    starterCode: (isCoding && starterCodeOf(draft)) || {},
    files: editsFiles(draft.kind) ? namedFiles(draft).map((file) => ({ path: file.path.trim(), content: file.content })) : [],
    dataFiles: isWorkspaceKind(draft.kind) ? readOnlyFiles(draft) : [],
    testCases: isCoding && !draft.functionGrading && draft.kind !== 'data_science'
      ? draft.tests
        // A check's expected output is not known until it has run.
        .filter((testCase) => !testCase.hidden && (testCase.input.trim() || testCase.expectedOutput.trim()))
        .map(({ input, expectedOutput }) => ({ input, expectedOutput: isWorkspaceKind(draft.kind) ? '' : expectedOutput }))
      : [],
    dbType: template.family === 'sql' || template.family === 'mongodb' ? template.family : null,
    schemaDefinition: template.family === 'sql' || template.family === 'mongodb' ? draft.schemaDefinition : '',
    written: template.family === 'written',
    quiz: template.family === 'quiz' ? draft.questions.map(({ prompt, options }) => ({ prompt, options })) : [],
    aiAssistant: template.aiAssistedOption && draft.aiAssistant,
  };
}
