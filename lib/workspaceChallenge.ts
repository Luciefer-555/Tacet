/**
 * The fields of a new multi-file challenge (D-77). Expected outputs are not
 * among them: the route records those from the company's reference solution.
 */

import { z } from 'zod';

import { editedFilesError, editsFiles, parseBundle, workspaceFilesError, workspaceRun, WORKSPACE_LIMITS, type WorkspaceFile } from './workspace';
import { MAX_CASE_TEXT } from './problemSchemas';

/** Every case is a sandbox run with its own copy of the files. */
export const MAX_WORKSPACE_CASES = 10;

const casesSchema = z.array(z.object({
  input: z.string().max(MAX_CASE_TEXT),
  // Accepted and thrown away: what a case expects comes from a run.
  expectedOutput: z.string().max(MAX_CASE_TEXT).optional(),
  hidden: z.boolean().optional(),
}).strict()).min(1).max(MAX_WORKSPACE_CASES);

const filesSchema = z.array(z.object({ path: z.string().max(260), content: z.string().max(WORKSPACE_LIMITS.bytes) }).strict());

export type WorkspaceCase = { input: string; expectedOutput: string; hidden: boolean };
export type WorkspaceDraft = { ok: true; testCases: WorkspaceCase[]; dataFiles: WorkspaceFile[] } | { ok: false; error: string };

/** A case as stored before its output is recorded. Data science keeps every case hidden: its output is the answer. */
export function workspaceCases(kind: string, cases: unknown): WorkspaceCase[] | string {
  const parsed = casesSchema.safeParse(cases);
  if (!parsed.success) return `Add from 1 to ${MAX_WORKSPACE_CASES} checks, each at most 32 KiB.`;
  if (editsFiles(kind) && parsed.data.some((entry) => !entry.input.trim())) return 'Every check needs its check script.';
  return parsed.data.map((entry) => ({ input: entry.input, expectedOutput: '', hidden: kind === 'data_science' ? true : entry.hidden === true }));
}

const starterSchema = z.record(z.string(), z.string());

export function workspaceDraft(kind: string, language: string, body: Record<string, unknown>): WorkspaceDraft {
  const refuse = (error: string): WorkspaceDraft => ({ ok: false, error });
  if (body.gradingMode === 'function_signature' || body.stages !== undefined) return refuse('This kind of challenge is checked by what its run prints, with no stages.');

  const testCases = workspaceCases(kind, body.testCases);
  if (typeof testCases === 'string') return refuse(testCases);
  const files = filesSchema.safeParse(body.dataFiles ?? []);
  if (!files.success) return refuse(`Send the files as a list of names and contents, at most ${WORKSPACE_LIMITS.bytes / 1024} KiB together.`);
  const dataFiles = files.data;
  const dataError = workspaceFilesError(dataFiles);
  if (dataError) return refuse(dataError);

  if (!editsFiles(kind)) {
    if (!dataFiles.length) return refuse('Add the dataset students analyse.');
    if (dataFiles.some((file) => file.path === 'solution.py')) return refuse('A dataset cannot be named solution.py.');
    return { ok: true, testCases, dataFiles };
  }

  const starterCode = starterSchema.safeParse(body.starterCode);
  const editable = starterCode.success ? parseBundle(starterCode.data[language]) : null;
  if (!starterCode.success || !editable) return refuse('Add the files students will start from.');
  const editableError = editedFilesError(editable);
  if (editableError) return refuse(editableError);
  if (dataFiles.some((file) => editable.some((other) => other.path === file.path))) return refuse('A file cannot be both edited by students and read only.');
  if (!workspaceRun({ templateKind: kind, starterCode: starterCode.data, dataFiles }, String(body.referenceSolution ?? ''), language, [])) {
    return refuse('Your solution must have exactly the files students edit.');
  }
  return { ok: true, testCases, dataFiles };
}
