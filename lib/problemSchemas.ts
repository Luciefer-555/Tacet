import { z } from 'zod';

/** Every case is a sandboxed run on each Run/Submit, so cases are bounded in count and size. */
export const MAX_TEST_CASES = 50;
export const MAX_CASE_TEXT = 32 * 1024;

export const NO_EXPECTED_OUTPUT_ERROR = 'At least one test must expect some output, or a program that prints nothing would pass.';

/** A single test may expect no output. All of them expecting none would let an empty program pass. */
export const expectsSomeOutput = (cases: Array<{ expectedOutput: string }>) => cases.some((testCase) => testCase.expectedOutput.trim() !== '');

export const stdinTestCasesSchema = z.array(z.object({
  input: z.string().max(MAX_CASE_TEXT),
  expectedOutput: z.string().max(MAX_CASE_TEXT),
  hidden: z.boolean().optional(),
}).strict()).min(1).max(MAX_TEST_CASES);

/** Cases whose outputs are the answers. A seeded challenge's are templates, so it uses the schema above. */
export const answeredTestCasesSchema = stdinTestCasesSchema.refine(expectsSomeOutput, NO_EXPECTED_OUTPUT_ERROR);

export const functionTestCasesSchema = z.array(z.object({
  inputs: z.record(z.string(), z.unknown()),
  expectedOutput: z.unknown(),
  hidden: z.boolean().optional(),
}).strict().refine((testCase) => JSON.stringify(testCase).length <= 2 * MAX_CASE_TEXT)).min(1).max(MAX_TEST_CASES);

/**
 * The plain fields of a new challenge, with the limits of the model and of the
 * edit panel. Checked before any solution runs: a challenge the database would
 * refuse must not cost a sandbox run, or be refused in the database's words.
 */
const problemFieldsSchema = z.object({
  title: z.string('Title is required.').trim().min(1, 'Title is required.').max(200, 'Title can be at most 200 characters.'),
  description: z.string('Description is required.').trim().min(1, 'Description is required.').max(20_000, 'Description can be at most 20,000 characters.'),
  difficulty: z.string('Difficulty must be Easy, Medium or Hard.').regex(/^(easy|medium|hard)$/i, 'Difficulty must be Easy, Medium or Hard.').nullish(),
  status: z.enum(['open', 'closed', 'draft'], 'Status must be open, closed or draft.').nullish(),
  gradingMode: z.enum(['stdin_stdout', 'function_signature'], 'Grading mode must be stdin_stdout or function_signature.').nullish(),
  archetype: z.string('Archetype must be text.').max(200, 'Archetype can be at most 200 characters.').nullish(),
  requiredSkills: z.array(z.object({ name: z.string().trim().min(1), weight: z.number().min(0).optional() }), 'Required skills must be a list.').nullish(),
  functionName: z.string('Function name must be text.').nullish(),
  returnType: z.string('Return type must be text.').nullish(),
  parameters: z.array(z.object({ name: z.string().min(1), type: z.string().min(1) }), 'Parameters must be a list.').nullish(),
}, 'Send the challenge as a JSON object.');

/** What is wrong with a new challenge's plain fields, in words for its author, or null. */
export function problemFieldsError(body: unknown): string | null {
  const issue = problemFieldsSchema.safeParse(body).error?.issues[0];
  if (!issue) return null;
  if (issue.path.length <= 1) return issue.message;
  return issue.path[0] === 'requiredSkills'
    ? 'Each required skill needs a name, and a weight of 0 or more.'
    : 'Each parameter needs a name and a type.';
}

export const TEST_CASES_ERROR = `Test cases: at most ${MAX_TEST_CASES} per problem, each input and expected output at most 32 KB.`;
