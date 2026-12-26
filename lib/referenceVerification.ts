import { z } from 'zod';
import { WORKSPACE_KINDS } from '@/lib/workspace';
import { gradeCodeAgainstProblem } from '@/lib/submissionGrading';
import { acquireRunnerSlot } from '@/lib/executionSlots';
import { RunnerError } from '@/lib/runner/index';
import { expectsSomeOutput, functionTestCasesSchema, MAX_CASE_TEXT, NO_EXPECTED_OUTPUT_ERROR, stdinTestCasesSchema } from '@/lib/problemSchemas';
import { SUBMISSION_LANGUAGES } from '@/lib/challengeLanguages';

/** The mentor's reference solution. Stored select:false; never sent to students. */
export const referenceFieldsSchema = z.object({
  referenceSolution: z.string().min(1).max(64 * 1024),
  referenceLanguage: z.enum(SUBMISSION_LANGUAGES),
});

/** Body of POST /api/problems/verify-tests: the draft's tests and reference solution. */
export const verifyTestsSchema = z.object({
  gradingMode: z.enum(['stdin_stdout', 'function_signature']).default('stdin_stdout'),
  testCases: stdinTestCasesSchema.optional(),
  functionTestCases: functionTestCasesSchema.optional(),
  functionName: z.string().max(100).optional(),
  parameters: z.array(z.object({ name: z.string().max(100), type: z.string().max(100) })).max(20).optional(),
  returnType: z.string().max(100).optional(),
  referenceSolution: referenceFieldsSchema.shape.referenceSolution,
  referenceLanguage: referenceFieldsSchema.shape.referenceLanguage,
  // Multi-file challenges (D-77): the files the run needs beside the solution.
  templateKind: z.enum(WORKSPACE_KINDS).optional(),
  starterCode: z.record(z.string().max(20), z.string().max(64 * 1024)).optional(),
  dataFiles: z.array(z.object({ path: z.string().max(260), content: z.string().max(256 * 1024) }).strict()).max(10).optional(),
}).strict().refine(
  (body) => body.gradingMode === 'function_signature' ? Boolean(body.functionTestCases) : Boolean(body.testCases),
  'Add test cases to verify.',
  // A multi-file challenge has no typed outputs: the run records them.
).refine((body) => Boolean(body.templateKind) || !body.testCases || expectsSomeOutput(body.testCases), NO_EXPECTED_OUTPUT_ERROR);

export type VerifySpec = {
  templateKind?: string | null;
  starterCode?: Record<string, string> | null;
  dataFiles?: Array<{ path: string; content: string }> | null;
  gradingMode?: string;
  testCases?: unknown[];
  functionTestCases?: unknown[];
  functionName?: string;
  parameters?: unknown[];
  returnType?: string;
};

export type VerificationResult =
  | { busy: true }
  | { busy: false; runnerError: RunnerError }
  | {
      busy: false;
      allPassed: boolean;
      results: Array<{ index: number; hidden: boolean; input: string; expectedOutput: string; actualOutput: string; passed: boolean; verdict: string }>;
    };

/**
 * Run a reference solution against every test case (sample and hidden) through a
 * shared runner slot, with the same grading code as Submit. Busy when no slot is
 * free; a runner failure is returned, never thrown, so the route can say what happened.
 */
export async function verifyReferenceSolution(spec: VerifySpec, code: string, language: string): Promise<VerificationResult> {
  const releaseSlot = await acquireRunnerSlot();
  if (!releaseSlot) return { busy: true };
  try {
    const isFunction = spec.gradingMode === 'function_signature';
    let graded;
    try {
      graded = await gradeCodeAgainstProblem(spec as any, code, isFunction ? 'java' : language);
    } catch (error) {
      if (error instanceof RunnerError) return { busy: false, runnerError: error };
      throw error;
    }
    return {
      busy: false,
      allPassed: graded.totalCases > 0 && graded.passedCases === graded.totalCases,
      results: graded.testResults.map((result, index) => ({
        index,
        hidden: result.hidden,
        input: result.input,
        expectedOutput: result.expectedOutput,
        actualOutput: result.actualOutput,
        passed: result.passed,
        verdict: result.verdict,
      })),
    };
  } finally {
    await releaseSlot();
  }
}

/**
 * A multi-file challenge's expected outputs are never typed: they are what the
 * company's reference solution really printed (D-77). Every case has to run to
 * a clean exit and print something a later run can be compared with.
 */
export async function recordExpectedOutputs<T extends { input: string; hidden?: boolean }>(spec: Omit<VerifySpec, 'testCases'> & { testCases: T[] }, code: string, language: string) {
  const blank = spec.testCases.map((testCase) => ({ ...testCase, expectedOutput: '' }));
  const run = await verifyReferenceSolution({ ...spec, testCases: blank }, code, language);
  if (run.busy || 'runnerError' in run) return run;
  const results = run.results.map((result) => {
    const exitedCleanly = result.verdict === 'wrong_answer' || result.verdict === 'passed';
    const printed = result.actualOutput.trim() !== '' && result.actualOutput.length <= MAX_CASE_TEXT;
    return { ...result, expectedOutput: result.actualOutput, passed: exitedCleanly && printed };
  });
  return {
    busy: false as const,
    allPassed: results.length > 0 && results.every((result) => result.passed),
    results,
    testCases: blank.map((testCase, index) => ({ ...testCase, expectedOutput: results[index]?.actualOutput ?? '' })),
  };
}

export const REFERENCE_REQUIRED = 'Paste a reference solution and verify the tests before publishing.';
export const REFERENCE_FAILED = 'The reference solution does not pass every test case. Fix the tests or the solution and verify again.';
