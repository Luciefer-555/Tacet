import { z } from 'zod';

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
  sourceCompany: z.string().min(1, 'sourceCompany is required'),
  sourceUrl: z.string()
    .url('sourceUrl must be a valid URL')
    .refine((u) => u.toLowerCase().startsWith('https://'), 'sourceUrl must use https://'),
  sourceLicence: z.string().min(1, 'sourceLicence is required'),
  sourceFetchedAt: z.string().refine(
    (s) => !isNaN(Date.parse(s)),
    'sourceFetchedAt must be an ISO date string',
  ),
});

export function normalizeSourceUrl(url) {
  const u = new URL(url);
  u.hostname = u.hostname.toLowerCase();
  u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  u.hash = '';
  u.search = '';
  return u.toString();
}
