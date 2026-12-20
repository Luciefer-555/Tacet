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

const execute = async ({ programs }) => programs.map(({ stdin }) => ({ stdout: `ran:${stdin.trim()}`, stderr: '', exitCode: 0, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false }));

/** A shared runner slot that is always free. The real one needs a database. */
const freeSlot = async () => async () => {};

test('stages share a seed but keep separate cached expected outputs', async () => {
  const saved = new Map();
  const key = filter => `${filter.problemId}:${filter.studentId}:${filter.stageIndex}`;
  const model = {
    findOne: filter => ({ select: async () => saved.get(key(filter)) }),
    create: async doc => { saved.set(key(doc), doc); return doc; },
  };
  const first = await getOrCreateVariantInstance(problem({ stageIndex: 0 }), STUDENT, { model, execute, acquireSlot: freeSlot });
  const second = await getOrCreateVariantInstance(problem({ stageIndex: 1, description: 'Stage two {{window}}.' }), STUDENT, { model, execute, acquireSlot: freeSlot });
  assert.equal(saved.size, 2);
  assert.equal(first.seed, second.seed);
  assert.deepEqual(first.slotValues, second.slotValues);
  assert.notEqual(first.description, second.description);
});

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
    acquireSlot: freeSlot,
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
  const instance = await getOrCreateVariantInstance(problem(), STUDENT, { model, execute, acquireSlot: freeSlot });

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
  const instance = await getOrCreateVariantInstance(problem(), STUDENT, { model, execute, acquireSlot: freeSlot });

  assert.equal(instance.description, 'Allow 7 requests.', 'the row that won the unique index is the one in force');
  assert.equal(model.calls.findOne, 2, 'a duplicate key means re-read, not fail');
});

test('a problem without seeded variants gets no instance at all', async () => {
  const model = fakeModel();
  const instance = await getOrCreateVariantInstance(
    problem({ seededVariants: { enabled: false, slots: [] } }),
    STUDENT,
    { model, execute, acquireSlot: freeSlot },
  );

  assert.equal(instance, null);
  assert.equal(model.calls.findOne, 0, 'nothing to look up when the challenge does not vary');
  assert.equal(model.calls.create, 0);
});

test('a student gets the problem rewritten to their own variant', async () => {
  const model = fakeModel();
  const view = await loadStudentVariantProblem(problem(), STUDENT, { model, execute, acquireSlot: freeSlot });

  assert.notEqual(view.description, 'Allow {{window}} requests.');
  assert.doesNotMatch(JSON.stringify(view.testCases), /\{\{/);
  assert.equal(view.problemFormat, 'coding', 'everything else about the problem is unchanged');
  assert.match(view.testCases[0].expectedOutput, /^ran:\d+$/);
});

test('a problem without seeded variants is handed back exactly as it came', async () => {
  const model = fakeModel();
  const original = problem({ seededVariants: { enabled: false, slots: [] } });
  const view = await loadStudentVariantProblem(original, STUDENT, { model, execute, acquireSlot: freeSlot });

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
      acquireSlot: freeSlot,
      loadReference: async () => {
        loaded += 1;
        return { referenceSolution: 'print(input())', referenceLanguage: 'python' };
      },
    },
  );

  assert.equal(loaded, 1, 'referenceSolution is select: false, so it has to be asked for');
  assert.match(view.testCases[0].expectedOutput, /^ran:\d+$/);
});

test('building a variant takes a shared runner slot, and releases it', async () => {
  // Spec 1 executes the reference solution once per case. Without a slot a
  // cohort opening a challenge at the same moment would run past the shared
  // execution cap that every other path respects.
  const model = fakeModel();
  let released = 0;
  const acquireSlot = async () => async () => {
    released += 1;
  };
  await getOrCreateVariantInstance(problem(), STUDENT, { model, execute, acquireSlot });
  assert.equal(released, 1, 'the slot must be released even on the happy path');
});

test('a build with no slot free is refused, and nothing is executed or stored', async () => {
  const model = fakeModel();
  let executed = 0;
  await assert.rejects(
    () => getOrCreateVariantInstance(problem(), STUDENT, {
      model,
      execute: async (...args) => {
        executed += 1;
        return execute(...args);
      },
      acquireSlot: async () => null,
    }),
    (error) => error.code === 'EXECUTION_BUSY',
  );
  assert.equal(executed, 0);
  assert.equal(model.calls.create, 0);
});

test('a stored variant needs no slot at all', async () => {
  const stored = {
    seed: 'abc',
    slotValues: { window: 4 },
    description: 'Allow 4 requests.',
    testCases: [{ input: '4\n', expectedOutput: 'ran:4', hidden: false }],
  };
  const model = fakeModel({ stored });
  let acquired = 0;
  await getOrCreateVariantInstance(problem(), STUDENT, {
    model,
    execute,
    acquireSlot: async () => {
      acquired += 1;
      return async () => {};
    },
  });
  assert.equal(acquired, 0, 'reading back a variant executes nothing');
});

test('opening a challenge while the runner is down or busy is a clear 503, never a crash', async () => {
  const { variantOpenFailure, ExecutionBusyError } = await import('../lib/variantInstanceStore.ts');
  const { RunnerError } = await import('../lib/runner/index.ts');
  const down = variantOpenFailure(new RunnerError('unavailable'));
  assert.equal(down?.status, 503);
  assert.equal(down?.body.code, 'RUNNER_UNAVAILABLE');
  const limited = variantOpenFailure(new RunnerError('rate_limited'));
  assert.equal(limited?.body.code, 'EXECUTION_BUSY');
  const busy = variantOpenFailure(new ExecutionBusyError());
  assert.equal(busy?.status, 503);
  assert.equal(busy?.body.code, 'EXECUTION_BUSY');
  assert.equal(variantOpenFailure(new Error('database down')), null, 'anything else is not the runner and is rethrown');
});
