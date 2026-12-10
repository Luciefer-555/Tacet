import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenProblemInputSchema } from './schema.mjs';

const validBase = {
  title: 'Reverse a String',
  statement: 'Write a function that reverses a string.',
  difficulty: 'Easy',
  problemFormat: 'coding',
  testCases: [
    { input: 'hello', expectedOutput: 'olleh', hidden: false },
    { input: 'world', expectedOutput: 'dlrow', hidden: true },
  ],
  starterCode: { python: 'def solve(s):\n    return s[::-1]\n' },
  referenceSolution: 'import sys\nprint(sys.stdin.read().strip()[::-1])\n',
  referenceLanguage: 'python',
  sourceCompany: 'Acme Corp',
  sourceUrl: 'https://example.com/problems/reverse-string',
  sourceLicence: 'MIT',
  sourceFetchedAt: '2026-01-15T00:00:00Z',
};

test('schema accepts a valid open problem file', () => {
  const result = OpenProblemInputSchema.safeParse(validBase);
  assert.equal(result.success, true, 'valid file should pass');
});

test('schema rejects missing title', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, title: undefined });
  assert.equal(result.success, false);
  assert.ok(result.error.issues.some((i) => i.path.includes('title')));
});

test('schema rejects missing statement', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, statement: undefined });
  assert.equal(result.success, false);
});

test('schema rejects missing difficulty', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, difficulty: undefined });
  assert.equal(result.success, false);
});

test('schema rejects missing problemFormat', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, problemFormat: undefined });
  assert.equal(result.success, false);
});

test('schema rejects missing testCases', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, testCases: undefined });
  assert.equal(result.success, false);
});

test('schema rejects empty testCases', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, testCases: [] });
  assert.equal(result.success, false);
});

test('schema rejects missing starterCode', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, starterCode: undefined });
  assert.equal(result.success, false);
});

test('schema rejects empty starterCode', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, starterCode: {} });
  assert.equal(result.success, false);
});

test('schema rejects missing sourceCompany', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, sourceCompany: undefined });
  assert.equal(result.success, false);
});

test('schema rejects non-https sourceUrl', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, sourceUrl: 'http://example.com/p' });
  assert.equal(result.success, false);
});

test('schema rejects missing sourceLicence', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, sourceLicence: undefined });
  assert.equal(result.success, false);
});

test('schema rejects empty sourceLicence', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, sourceLicence: '' });
  assert.equal(result.success, false);
});

test('schema rejects invalid sourceFetchedAt', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, sourceFetchedAt: 'not-a-date' });
  assert.equal(result.success, false);
});

test('schema accepts open_ended format', () => {
  const result = OpenProblemInputSchema.safeParse({ ...validBase, problemFormat: 'open_ended' });
  assert.equal(result.success, true);
});
