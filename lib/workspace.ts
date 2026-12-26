/**
 * Challenges made of several files (D-77): project tasks, DevOps tasks and data
 * science. A student's editable files travel as one string, so drafts,
 * attempts, review and ranking handle them like any other code.
 *
 * Pure: safe to import from a client component.
 */

import { isWorkspacePath, RUNNER_LIMITS, type RunTestsRequest } from './runner/policy';

export interface WorkspaceFile { path: string; content: string }

/** Each of the two sets, the files a student edits and the files they only read. */
export const WORKSPACE_LIMITS = Object.freeze({ files: 10, bytes: 256 * 1024 });

export const WORKSPACE_KINDS = ['project_task', 'devops', 'data_science'] as const;

export const isWorkspaceKind = (kind: unknown): boolean => (WORKSPACE_KINDS as readonly unknown[]).includes(kind);

/** Data science is one program beside a dataset; the other two are several files. */
export const editsFiles = (kind: unknown): boolean => kind === 'project_task' || kind === 'devops';

export const WRONG_FILES = 'The submitted files do not match the files of this challenge.';

const MARKER = '//// tacet-file: ';

export const bundleFiles = (files: WorkspaceFile[]): string => files.map((file) => `${MARKER}${file.path}\n${file.content}`).join('\n');

/** The files in a bundle, or null when the text is not one. */
export function parseBundle(bundle: unknown): WorkspaceFile[] | null {
  if (typeof bundle !== 'string' || !bundle.startsWith(MARKER)) return null;
  const files: Array<{ path: string; lines: string[] }> = [];
  for (const line of bundle.split('\n')) {
    if (line.startsWith(MARKER)) files.push({ path: line.slice(MARKER.length).trimEnd(), lines: [] });
    else files[files.length - 1].lines.push(line);
  }
  return files.map((file) => ({ path: file.path, content: file.lines.join('\n') }));
}

/** What is wrong with a set of files, in words for the person who sent them, or null. */
export function workspaceFilesError(files: WorkspaceFile[]): string | null {
  if (files.length > WORKSPACE_LIMITS.files) return `Use at most ${WORKSPACE_LIMITS.files} files.`;
  const paths = new Set<string>();
  let bytes = 0;
  for (const { path, content } of files) {
    if (!isWorkspacePath(path)) return `"${path.slice(0, 80)}" cannot be a file name here. Use a relative name such as app/main.py, not starting with a dot or tacet_.`;
    if (paths.has(path)) return `"${path}" is listed twice.`;
    paths.add(path);
    if (content.split('\n').some((line) => line.startsWith(MARKER))) return `"${path}" has a line starting with "${MARKER.trim()}", which is reserved.`;
    bytes += new TextEncoder().encode(content).length;
  }
  if ([...paths].some((path) => [...paths].some((other) => other.startsWith(`${path}/`)))) return 'A name is used both as a file and as a folder.';
  return bytes > WORKSPACE_LIMITS.bytes ? `The files are larger than ${WORKSPACE_LIMITS.bytes / 1024} KiB together.` : null;
}

/** The same for the files a student edits, which also have to fit in one submission. */
export function editedFilesError(files: WorkspaceFile[]): string | null {
  const error = workspaceFilesError(files);
  if (error) return error;
  return new TextEncoder().encode(bundleFiles(files)).length > RUNNER_LIMITS.maxCodeBytes
    ? `The files students edit are larger than ${RUNNER_LIMITS.maxCodeBytes / 1024} KiB together.`
    : null;
}

export interface WorkspaceProblem {
  templateKind?: string | null;
  starterCode?: Record<string, string> | null;
  dataFiles?: WorkspaceFile[] | null;
}

const PROJECT_RUNNERS: Record<string, string> = { python: 'python_project', javascript: 'javascript_project', shell: 'shell_check' };

const plainFiles = (files: WorkspaceFile[] | null | undefined) => (files ?? []).map(({ path, content }) => ({ path, content }));

/**
 * What to run for a submission against these cases, or null when the submitted
 * files are not exactly the ones the challenge lets a student edit. A project's
 * or DevOps case input is the company's check script; data science's is stdin.
 */
export function workspaceRun(problem: WorkspaceProblem, code: string, language: string, cases: Array<{ input?: string }>): RunTestsRequest | null {
  const readOnly = plainFiles(problem.dataFiles);
  if (!editsFiles(problem.templateKind)) {
    return { language: 'python_data', programs: cases.map((testCase) => ({ code, stdin: testCase.input ?? '', files: readOnly })) };
  }
  const editable = parseBundle(problem.starterCode?.[language]);
  const submitted = parseBundle(code);
  const runner = PROJECT_RUNNERS[language];
  if (!runner || !editable || !submitted || submitted.length !== editable.length || workspaceFilesError(submitted)) return null;
  const byPath = new Map(submitted.map((file) => [file.path, file]));
  if (!editable.every((file) => byPath.has(file.path))) return null;
  const files = [...editable.map((file) => byPath.get(file.path)!), ...readOnly];
  return { language: runner, programs: cases.map((testCase) => ({ code: testCase.input ?? '', stdin: '', files })) };
}

/** Whether a student's submission can be run at all; checked before it costs an attempt. */
export function submittedFilesError(problem: WorkspaceProblem, code: string, language: string): string | null {
  if (!editsFiles(problem.templateKind)) return null;
  return workspaceRun(problem, code, language, []) ? null : WRONG_FILES;
}

