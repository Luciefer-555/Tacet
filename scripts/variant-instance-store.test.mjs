import test from 'node:test';
import assert from 'node:assert/strict';

import { getOrCreateVariantInstance, loadStudentVariantProblem } from '../lib/variantInstanceStore.ts';

/**
 * A student's variant is built once and then read back. Two requests racing on
 * a student's first open of a challenge must not end up with two different sets
 * of numbers, so the unique index is the arbiter and a duplicate-key error is a
 * signal to re-read, not a failure.
 */

const STUDENT = '507f1f77bcf86cd799439011';
const CHALLENGE = '507f1f77bcf86cd799439099';

const problem = (overrides = {}) => ({
  _id: CHALLENGE,
  problemFormat: 'coding',
  visibility: 'restricted',
  description: 'Allow {{window}} requests.',
  testCases: [{ input: '{{window}}\n', expectedOutput: 'template', hidden: false }],
  referenceSolution: 'print(input())',
  referenceLanguage: 'python',
  seededVariants: { enabled: true, slots: [{ name: 'window', type: 'int', min: 2, max: 9 }] },
  ...overrides,
});

const execute = async (language, code, stdin) => ({ output: `ran:${stdin.trim()}`, statusId: 3 });

/** A stand-in for the Mongoose model, with one row at most. */
function fakeModel({ stored = null, failCreateWith = null } = {}) {
  const calls = { findOne: 0, create: 0 };
  return {
    calls,
    findOne() {
      calls.findOne += 1;
      return { select: async () => (calls.findOne === 1 ? stored : stored ?? failCreateWith?.row ?? null) };
    },
    async create(doc) {
      calls.create += 1;
      if (failCreateWith) {
        stored = failCreateWith.row;
        const error = new Error('duplicate');
        error.code = 11000;
        throw error;
      }
      stored = doc;
      return doc;
    },
  };
}

test('a stored variant is read back without executing anything', async () => {
  const stored = {
    seed: 'abc',
    slotValues: { window: 4 },
    description: 'Allow 4 requests.',
    testCases: [{ input: '4\n', expectedOutput: 'ran:4', hidden: false }],
  };
  const model = fakeModel({ stored });
  let executed = 0;
  const instance = await getOrCreateVariantInstance(problem(), STUDENT, {
    model,
    execute: async (...args) => {
      executed += 1;
      return execute(...args);
    },
  });

  assert.equal(executed, 0, 'a second open must not re-run the reference solution');
  assert.equal(model.calls.create, 0);
  assert.equal(instance.description, 'Allow 4 requests.');
});

test('a first open builds the variant and stores it', async () => {
  const model = fakeModel();
  const instance = await getOrCreateVariantInstance(problem(), STUDENT, { model, execute });

  assert.equal(model.calls.create, 1);
  assert.match(instance.testCases[0].expectedOutput, /^ran:\d+$/);
  assert.doesNotMatch(JSON.stringify(instance), /\{\{/);
});

test('two requests racing on the first open settle on one stored variant', async () => {
  const winner = {
    seed: 'winner',
    slotValues: { window: 7 },
    description: 'Allow 7 requests.',
    testCases: [{ input: '7\n', expectedOutput: 'ran:7', hidden: false }],
  };
  const model = fakeModel({ failCreateWith: { row: winner } });
  const instance = await getOrCreateVariantInstance(problem(), STUDENT, { model, execute });

  assert.equal(instance.description, 'Allow 7 requests.', 'the row that won the unique index is the one in force');
  assert.equal(model.calls.findOne, 2, 'a duplicate key means re-read, not fail');
});

test('a problem without seeded variants gets no instance at all', async () => {
  const model = fakeModel();
  const instance = await getOrCreateVariantInstance(
    problem({ seededVariants: { enabled: false, slots: [] } }),
    STUDENT,
    { model, execute },
  );

  assert.equal(instance, null);
  assert.equal(model.calls.findOne, 0, 'nothing to look up when the challenge does not vary');
  assert.equal(model.calls.create, 0);
});

test('a student gets the problem rewritten to their own variant', async () => {
  const model = fakeModel();
  const view = await loadStudentVariantProblem(problem(), STUDENT, { model, execute });

  assert.notEqual(view.description, 'Allow {{window}} requests.');
  assert.doesNotMatch(JSON.stringify(view.testCases), /\{\{/);
  assert.equal(view.problemFormat, 'coding', 'everything else about the problem is unchanged');
  assert.match(view.testCases[0].expectedOutput, /^ran:\d+$/);
});

test('a problem without seeded variants is handed back exactly as it came', async () => {
  const model = fakeModel();
  const original = problem({ seededVariants: { enabled: false, slots: [] } });
  const view = await loadStudentVariantProblem(original, STUDENT, { model, execute });

  assert.equal(view, original, 'no copy, no rewrite');
});

test('the reference solution is fetched when the caller did not select it', async () => {
  const model = fakeModel();
  let loaded = 0;
  const view = await loadStudentVariantProblem(
    problem({ referenceSolution: undefined, referenceLanguage: undefined }),
    STUDENT,
    {
      model,
      execute,
      loadReference: async () => {
        loaded += 1;
        return { referenceSolution: 'print(input())', referenceLanguage: 'python' };
      },
    },
  );

  assert.equal(loaded, 1, 'referenceSolution is select: false, so it has to be asked for');
  assert.match(view.testCases[0].expectedOutput, /^ran:\d+$/);
});
