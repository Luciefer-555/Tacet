import { z } from 'zod';
import { CHALLENGE_LANGUAGES } from '../../lib/challengeLanguages.ts';

const TestCaseSchema = z.object({
  input: z.string(),
  expectedOutput: z.string(),
  hidden: z.boolean(),
});

export const OpenProblemInputSchema = z.object({
  title: z.string().min(1, 'title is required'),
  statement: z.string().min(1, 'statement is required'),
  difficulty: z.string().min(1, 'difficulty is required'),
  problemFormat: z.enum(['open_ended', 'coding']),
  testCases: z.array(TestCaseSchema).min(1, 'at least one test case is required'),
  starterCode: z.record(z.string()).refine(
    (o) => Object.keys(o).length >= 1,
    'starter code for at least one language is required',
  ),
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
  if (value.problemFormat !== 'coding') return;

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
