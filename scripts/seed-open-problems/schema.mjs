import { z } from 'zod';
import { CHALLENGE_LANGUAGES } from '../../lib/challengeLanguages.ts';
import { stagesSchema } from '../../lib/problemStages.ts';

const TestCaseSchema = z.object({
  input: z.string(),
  expectedOutput: z.string(),
  hidden: z.boolean(),
});

export const OpenProblemInputSchema = z.object({
  stages: stagesSchema.optional(),
  title: z.string().min(1, 'title is required'),
  statement: z.string().min(1, 'statement is required'),
  difficulty: z.string().min(1, 'difficulty is required'),
  // 'database' is a SQL or MongoDB problem (item 9b): it carries a schema and a
  // reference query instead of test cases and starter code. The per-format
  // requirements are enforced in the superRefine below, so making these two
  // optional here does not relax anything for the other formats.
  problemFormat: z.enum(['open_ended', 'coding', 'database']),
  testCases: z.array(TestCaseSchema).optional(),
  starterCode: z.record(z.string()).optional(),
  dbType: z.enum(['sql', 'mongodb']).optional(),
  schemaDefinition: z.string().min(1).max(256 * 1024).optional(),
  referenceQuery: z.string().min(1).max(16 * 1024).optional(),
  resultComparisonMode: z.enum(['ordered', 'unordered']).optional(),
  /**
   * Rows the author derived from the statement by hand. Verification compares it
   * with what the reference query actually returns; a disagreement is the signal
   * that one of the two is wrong.
   */
  expectedRowCount: z.number().int().min(1).optional(),
  // Executed before the problem can be applied; see verifyReference.mjs.
  referenceSolution: z.string().min(1).max(64 * 1024).optional(),
  referenceLanguage: z.enum(CHALLENGE_LANGUAGES).optional(),
  sourceCompany: z.string().min(1, 'sourceCompany is required'),
  sourceUrl: z.string()
    .url('sourceUrl must be a valid URL')
    .refine((u) => u.toLowerCase().startsWith('https://'), 'sourceUrl must use https://'),
  sourceLicence: z.string().min(1, 'sourceLicence is required'),
  sourceFetchedAt: z.string().refine(
    (s) => !isNaN(Date.parse(s)),
    'sourceFetchedAt must be an ISO date string',
  ),
}).superRefine((value, ctx) => {
  if (value.stages) {
    if (value.problemFormat !== 'coding') ctx.addIssue({ code: 'custom', path: ['stages'], message: 'Only coding problems can have stages.' });
    value.stages.forEach((stage, index) => {
      if (!stage.referenceSolution || !CHALLENGE_LANGUAGES.includes(stage.referenceLanguage) ||
        !Object.keys(stage.starterCode).includes(stage.referenceLanguage) ||
        Object.keys(stage.starterCode).some(language => !Object.keys(value.starterCode ?? {}).includes(language))) {
        ctx.addIssue({ code: 'custom', path: ['stages', index], message: 'Every stage needs a reference and starter code in a parent problem language.' });
      }
    });
  }
  if (value.problemFormat === 'database') {
    for (const field of ['dbType', 'schemaDefinition', 'referenceQuery', 'expectedRowCount']) {
      if (value[field] === undefined) {
        ctx.addIssue({ code: 'custom', path: [field], message: `a database problem needs ${field}` });
      }
    }
    // A database problem is graded by query result, not by stdin/stdout, so these
    // would be dead fields that look like grading configuration.
    for (const field of ['testCases', 'starterCode', 'referenceSolution', 'referenceLanguage']) {
      if (value[field] !== undefined) {
        ctx.addIssue({ code: 'custom', path: [field], message: `a database problem must not carry ${field}` });
      }
    }
    // There is deliberately no `expectedResult` field. The schema strips keys it
    // does not declare, so one written into a file is dropped rather than
    // trusted: the stored expected result only ever comes from executing the
    // reference query (AGENTS rule 5).
    return;
  }

  if (!value.testCases || value.testCases.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['testCases'], message: 'at least one test case is required' });
  }
  if (!value.starterCode || Object.keys(value.starterCode).length === 0) {
    ctx.addIssue({ code: 'custom', path: ['starterCode'], message: 'starter code for at least one language is required' });
  }

  if (value.problemFormat !== 'coding') return;
  if (!value.testCases || !value.starterCode) return;

  // A coding problem with no reference solution cannot be verified, and an
  // unverified answer key marks correct students wrong.
  if (!value.referenceSolution) {
    ctx.addIssue({
      code: 'custom',
      path: ['referenceSolution'],
      message: 'a coding problem needs a referenceSolution so it can be executed before seeding',
    });
  }
  if (!value.referenceLanguage) {
    ctx.addIssue({
      code: 'custom',
      path: ['referenceLanguage'],
      message: 'a coding problem needs a referenceLanguage',
    });
  } else if (!Object.keys(value.starterCode).includes(value.referenceLanguage)) {
    // Otherwise the reference runs in a language students are not offered, so
    // passing proves nothing about the language they will actually write in.
    ctx.addIssue({
      code: 'custom',
      path: ['referenceLanguage'],
      message: `referenceLanguage "${value.referenceLanguage}" is not one of the starterCode languages (${Object.keys(value.starterCode).join(', ')})`,
    });
  }
  if (!value.testCases.some((testCase) => testCase.hidden)) {
    // With every case visible the statement is the answer key.
    ctx.addIssue({
      code: 'custom',
      path: ['testCases'],
      message: 'a coding problem needs at least one hidden test case',
    });
  }
});

export function normalizeSourceUrl(url) {
  const u = new URL(url);
  u.hostname = u.hostname.toLowerCase();
  u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  u.hash = '';
  u.search = '';
  return u.toString();
}
