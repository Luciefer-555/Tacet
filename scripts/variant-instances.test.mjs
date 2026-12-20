import test from 'node:test';
import assert from 'node:assert/strict';

import { variantSeed } from '../lib/seededVariants.ts';
import {
  ReferenceExecutionError,
  buildVariantForStudent,
  variantProblemView,
  assertAuthorable,
} from '../lib/variantInstances.ts';

/**
 * Turning a student's seeded variant into something gradable. The expected
 * output for a student's own numbers is whatever the reference solution printed
 * for them — never a template from the file (AGENTS rule 5, D-35) — so this
 * module executes it once per case and stores the result.
 */

const STUDENT = '507f1f77bcf86cd799439011';
const CHALLENGE = '507f1f77bcf86cd799439099';

const SLOTS = [
  { name: 'window', type: 'int', min: 2, max: 9 },
  { name: 'unit', type: 'choice', options: ['second', 'minute'] },
];

const problem = (overrides = {}) => ({
  _id: CHALLENGE,
  problemFormat: 'coding',
  visibility: 'restricted',
  description: 'Allow {{window}} per {{unit}}.',
  testCases: [
    { input: '{{window}}\n', expectedOutput: 'ignored template', hidden: false },
    { input: '{{window}} {{unit}}\n', expectedOutput: 'ignored template', hidden: true },
  ],
  referenceSolution: 'print(input())',
  referenceLanguage: 'python',
  seededVariants: { enabled: true, slots: SLOTS },
  ...overrides,
});

/**
 * A code-runner stand-in with the runTests contract: echoes the stdin of each
 * program, and records every program and every batch.
 */
function recordingExecutor(calls, { exitCode = 0, output, batches = [] } = {}) {
  return async ({ language, programs }) => {
    batches.push(programs.length);
    return programs.map(({ code, stdin }) => {
      calls.push({ language, code, stdin });
      return { stdout: output ?? `ran:${stdin.trim()}`, stderr: '', exitCode, runtimeMs: 10, timedOut: false, outputLimited: false, compileError: false };
    });
  };
}

test('the reference solution is executed once per case, in its own language', async () => {
  const calls = [];
  const batches = [];
  const built = await buildVariantForStudent(problem(), STUDENT, { execute: recordingExecutor(calls, { batches }) });

  assert.equal(calls.length, 2, 'one run per test case');
  assert.deepEqual(batches, [2], 'every case runs in one sandbox');
  for (const call of calls) {
    assert.equal(call.language, 'python');
    assert.equal(call.code, 'print(input())');
    assert.doesNotMatch(call.stdin, /\{\{/, 'the reference must run on the student\'s own numbers');
  }
  assert.equal(built.seed, variantSeed(STUDENT, CHALLENGE));
});

test('the stored expected output is what the reference printed, not the template', async () => {
  const built = await buildVariantForStudent(problem(), STUDENT, { execute: recordingExecutor([]) });
  const { window, unit } = built.slotValues;

  assert.equal(built.testCases[0].expectedOutput, `ran:${window}`);
  assert.equal(built.testCases[1].expectedOutput, `ran:${window} ${unit}`);
  for (const testCase of built.testCases) {
    assert.doesNotMatch(testCase.expectedOutput, /ignored template/, 'the file\'s expected output must be discarded');
  }
  assert.equal(built.testCases[1].hidden, true);
});

test('a reference run that does not finish cleanly is an error, not an answer key', async () => {
  const calls = [];
  await assert.rejects(
    () => buildVariantForStudent(problem(), STUDENT, { execute: recordingExecutor(calls, { exitCode: 1 }) }),
    ReferenceExecutionError
  );
});

test('a reference run producing no output at all is refused', async () => {
  await assert.rejects(
    () => buildVariantForStudent(problem(), STUDENT, { execute: recordingExecutor([], { output: '   ' }) }),
    /no output/i
  );
});

test('a seeded challenge with no reference solution cannot be built', async () => {
  await assert.rejects(
    () => buildVariantForStudent(problem({ referenceSolution: undefined }), STUDENT, { execute: recordingExecutor([]) }),
    /reference solution/i
  );
});

test('building is refused outright when the problem does not vary per student', async () => {
  const calls = [];
  await assert.rejects(
    () => buildVariantForStudent(problem({ seededVariants: { enabled: false, slots: SLOTS } }), STUDENT, {
      execute: recordingExecutor(calls),
    }),
    /does not use seeded variants/i
  );
  assert.equal(calls.length, 0, 'nothing should be executed');
});

test('the grading view carries the student cases and nothing of the template', () => {
  const instance = {
    seed: 'abc',
    slotValues: { window: 4, unit: 'second' },
    description: 'Allow 4 per second.',
    testCases: [{ input: '4\n', expectedOutput: 'ran:4', hidden: false }],
  };
  const view = variantProblemView(problem(), instance);

  assert.equal(view.description, 'Allow 4 per second.');
  assert.deepEqual(view.testCases, instance.testCases);
  assert.equal(view.variantSeed, 'abc');
  // Everything grading needs from the problem itself must still be there.
  assert.equal(view.problemFormat, 'coding');
  assert.equal(view._id, CHALLENGE);
});

test('authoring is refused unless the challenge can actually be seeded', () => {
  assert.equal(assertAuthorable(problem()), null);
  assert.match(
    assertAuthorable(problem({ referenceSolution: undefined })),
    /reference solution/i,
    'without one there is no way to know the expected output for a student\'s numbers'
  );
  assert.match(
    assertAuthorable(problem({ seededVariants: { enabled: true, slots: [{ name: 'Bad', type: 'int', min: 1, max: 2 }] } })),
    /name/
  );
  assert.match(
    assertAuthorable(problem({ description: 'Allow {{windwo}} per {{unit}}.' })),
    /windwo/,
    'a placeholder with no slot behind it must be caught while authoring'
  );
  assert.match(
    assertAuthorable(problem({ testCases: [{ input: '{{nope}}', expectedOutput: '', hidden: true }] })),
    /nope/
  );
  assert.match(
    assertAuthorable(problem({ description: 'Allow a fixed 5 per second.', testCases: [{ input: '5\n', expectedOutput: '', hidden: true }] })),
    /no placeholder/i,
    'slots nothing uses would vary nothing'
  );
  assert.equal(assertAuthorable(problem({ seededVariants: { enabled: false, slots: [] } })), null, 'off is always fine');
});
