import { z } from 'zod';
import { gradeCodeAgainstProblem } from '@/lib/submissionGrading';
import { acquireJudge0Slot } from '@/lib/executionSlots';
import { functionTestCasesSchema, stdinTestCasesSchema } from '@/lib/problemSchemas';
import { CHALLENGE_LANGUAGES } from '@/lib/challengeLanguages';

/** The mentor's reference solution. Stored select:false; never sent to students. */
export const referenceFieldsSchema = z.object({
  referenceSolution: z.string().min(1).max(64 * 1024),
  referenceLanguage: z.enum(CHALLENGE_LANGUAGES),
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
}).strict().refine(
  (body) => body.gradingMode === 'function_signature' ? Boolean(body.functionTestCases) : Boolean(body.testCases),
  'Add test cases to verify.',
);

export type VerifySpec = {
  gradingMode?: string;
  testCases?: unknown[];
  functionTestCases?: unknown[];
  functionName?: string;
  parameters?: unknown[];
  returnType?: string;
};

export type VerificationResult =
  | { busy: true }
  | {
      busy: false;
      allPassed: boolean;
      results: Array<{ index: number; hidden: boolean; input: string; expectedOutput: string; actualOutput: string; passed: boolean; verdict: string }>;
    };

/**
 * Run a reference solution against every test case (sample and hidden) through a
 * shared Judge0 slot, with the same grading code as Submit. Busy when no slot is free.
 */
export async function verifyReferenceSolution(spec: VerifySpec, code: string, language: string): Promise<VerificationResult> {
  const releaseSlot = await acquireJudge0Slot();
  if (!releaseSlot) return { busy: true };
  try {
    const isFunction = spec.gradingMode === 'function_signature';
    const graded = await gradeCodeAgainstProblem(spec as any, code, isFunction ? 'java' : language);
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

export const REFERENCE_REQUIRED = 'Paste a reference solution and verify the tests before publishing.';
export const REFERENCE_FAILED = 'The reference solution does not pass every test case. Fix the tests or the solution and verify again.';
