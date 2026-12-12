import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OpenProblemInputSchema } from './schema.mjs';
import { verifySeedReference } from './verifyReference.mjs';

const stage = { title: 'Echo', description: 'Echo one line.', starterCode: { python: '# start' },
  referenceSolution: 'print(input())', referenceLanguage: 'python',
  testCases: [{ input: 'a', expectedOutput: 'a', hidden: false }, { input: 'b', expectedOutput: 'b', hidden: true }] };
const fixture = { ...stage, title: 'Track', statement: 'An echo track.', difficulty: 'Easy', problemFormat: 'coding',
  sourceCompany: 'TACET', sourceUrl: 'https://example.com/tacet/staged-echo', sourceLicence: 'TACET original', sourceFetchedAt: '2026-12-11T00:00:00Z',
  stages: [stage, stage, stage] };

test('seed schema retains stages and requires a reference for every stage', () => {
  assert.equal(OpenProblemInputSchema.parse(fixture).stages.length, 3);
  assert.equal(OpenProblemInputSchema.safeParse({ ...fixture, stages: [stage, { ...stage, referenceSolution: undefined }] }).success, false);
});
test('verified seeder executes every stage, and a later broken reference fails the bundle', async () => {
  const good = await verifySeedReference(fixture);
  assert.equal(good.verified, true);
  assert.equal(good.results.length, 6);
  assert.deepEqual([...new Set(good.results.map(result => result.stageIndex))], [0, 1, 2]);
  const bad = await verifySeedReference({ ...fixture, stages: [stage, stage, { ...stage, referenceSolution: 'print("wrong")' }] });
  assert.equal(bad.verified, false);
  for (const result of bad.results.filter(result => result.hidden)) {
    assert.equal(result.input, undefined);
    assert.equal(result.expectedOutput, undefined);
    assert.equal(result.actualOutput, undefined);
  }
});
test('the authored tokenizer, pair counter and predictor execute all 24 cases', async () => {
  const sample = OpenProblemInputSchema.parse(JSON.parse(readFileSync('problems/pilot/staged-token-predictor.json', 'utf8')));
  assert.equal(sample.stages.length, 3);
  const verification = await verifySeedReference(sample);
  assert.equal(verification.results.length, 24);
  assert.equal(verification.verified, true, JSON.stringify(verification.results.filter(result => !result.passed).map(({ index, stageIndex }) => ({ index, stageIndex }))));
});
