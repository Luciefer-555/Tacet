import { z } from 'zod';

/** Every case is a sandboxed run on each Run/Submit, so cases are bounded in count and size. */
export const MAX_TEST_CASES = 50;
export const MAX_CASE_TEXT = 32 * 1024;

export const stdinTestCasesSchema = z.array(z.object({
  input: z.string().max(MAX_CASE_TEXT),
  expectedOutput: z.string().max(MAX_CASE_TEXT),
  hidden: z.boolean().optional(),
}).strict()).min(1).max(MAX_TEST_CASES);

export const functionTestCasesSchema = z.array(z.object({
  inputs: z.record(z.string(), z.unknown()),
  expectedOutput: z.unknown(),
  hidden: z.boolean().optional(),
}).strict().refine((testCase) => JSON.stringify(testCase).length <= 2 * MAX_CASE_TEXT)).min(1).max(MAX_TEST_CASES);

export const TEST_CASES_ERROR = `Test cases: at most ${MAX_TEST_CASES} per problem, each input and expected output at most 32 KB.`;
