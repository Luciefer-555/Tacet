import assert from 'node:assert/strict';
import { test } from 'node:test';

import Problem from '../models/problem.ts';
import Submission from '../models/submission.ts';

// Imported modules read these at load time; nothing connects. Placeholders only.
for (const name of ['MONGODB_URI', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD', 'RANKING_SERVICE_SECRET']) {
  process.env[name] ??= name === 'MONGODB_URI' ? 'mongodb://127.0.0.1:1/test' : name === 'NEO4J_URI' ? 'bolt://127.0.0.1:1' : 'test-only';
}
const { applyChallengeEdit } = await import('../lib/challengeEditing.ts');
const { SAMPLE_VARIANT_COUNT, sampleVariantFailure } = await import('../lib/publishGate.ts');

const PROBLEM_ID = '507f1f77bcf86cd799439011';

const seeded = (overrides = {}) => ({
  _id: PROBLEM_ID,
  problemFormat: 'coding',
  gradingMode: 'stdin_stdout',
  description: 'Echo {{window}}.',
  testCases: [{ input: '{{window}}', expectedOutput: 'template', hidden: true }],
  referenceSolution: 'print(input())',
  referenceLanguage: 'python',
  seededVariants: { enabled: true, slots: [{ name: 'window', type: 'int', min: 1, max: 99999 }] },
  ...overrides,
});

const clean = (stdout) => ({ stdout, stderr: '', exitCode: 0, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false });
const echo = async ({ programs }) => programs.map((program) => clean(`${program.stdin}\n`));

test('a seeded challenge passes when its reference solution runs on every sample variant', async () => {
  const inputs = [];
  const failure = await sampleVariantFailure(seeded(), {
    execute: async (request) => { inputs.push(request.programs[0].stdin); return echo(request); },
  });
  assert.equal(failure, null);
  assert.equal(inputs.length, SAMPLE_VARIANT_COUNT);
  assert.equal(new Set(inputs).size, SAMPLE_VARIANT_COUNT, 'each sample is a different variant');
});

test('a seeded challenge is refused when its reference solution crashes on any sample variant', async () => {
  let calls = 0;
  const failure = await sampleVariantFailure(seeded(), {
    execute: async (request) => {
      calls += 1;
      return calls < SAMPLE_VARIANT_COUNT ? echo(request) : request.programs.map(() => ({ ...clean(''), exitCode: 1 }));
    },
  });
  assert.match(failure, /did not run cleanly/);
});

test('a seeded challenge is refused when it has no reference solution, and nothing is executed', async () => {
  let calls = 0;
  const failure = await sampleVariantFailure(seeded({ referenceSolution: undefined }), { execute: async () => { calls += 1; return []; } });
  assert.match(failure, /reference solution/);
  assert.equal(calls, 0);
});

test('new test cases cannot be published on a challenge with no reference solution', async (context) => {
  let writes = 0;
  context.mock.method(Problem, 'findOneAndUpdate', () => { writes += 1; throw new Error('must not write'); });
  context.mock.method(Submission, 'countDocuments', async () => 0);

  const result = await applyChallengeEdit(
    { _id: PROBLEM_ID, problemFormat: 'coding', testCases: [{ input: 'a', expectedOutput: 'b', hidden: false }] },
    { testCases: [{ input: 'a', expectedOutput: 'a guess', hidden: false }] },
  );
  assert.equal(result.refused, true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'REFERENCE_REQUIRED');
  assert.equal(writes, 0);
});

test('new tests on a debugging challenge still need a hidden one', async (context) => {
  let writes = 0;
  context.mock.method(Problem, 'findOneAndUpdate', () => { writes += 1; throw new Error('must not write'); });
  const result = await applyChallengeEdit(
    {
      _id: PROBLEM_ID, problemFormat: 'coding', templateKind: 'debugging', enabledLanguages: ['python'],
      starterCode: { python: 'print(0)' }, referenceSolution: 'print(1)', referenceLanguage: 'python',
    },
    { testCases: [{ input: 'a', expectedOutput: 'b', hidden: false }] },
  );
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'STARTING_CODE_REQUIRED');
  assert.equal(writes, 0);
});
