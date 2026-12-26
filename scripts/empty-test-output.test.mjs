/**
 * A test may expect no output: "print every duplicate" has inputs with none.
 * The database used to refuse the empty string after the solution had already
 * run, which the poster saw as a 500. What stays refused is a challenge where no
 * test expects anything, since a program that prints nothing would pass it.
 *
 * A seeded challenge is the exception: its stored tests are templates whose
 * outputs are filled in by running the reference on each student's numbers.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import Problem from '../models/problem.ts';
import VariantInstance from '../models/variantInstance.ts';
import * as schemas from '../lib/problemSchemas.ts';

// lib/graphSync (imported by the grading module) reads these at import time; nothing connects.
process.env.NEO4J_URI ??= 'bolt://127.0.0.1:1';
process.env.NEO4J_USER ??= 'test';
process.env.NEO4J_PASSWORD ??= 'test';
const { verifyStageDefinitions } = await import('../lib/stageAuthoring.ts');
const { verifyTestsSchema } = await import('../lib/referenceVerification.ts');

const printed = { input: '1', expectedOutput: '1', hidden: false };
const silent = { input: '2', expectedOutput: '', hidden: true };

const errorsOn = (model, testCases) => Object.keys(new model({ testCases }).validateSync()?.errors ?? {})
  .filter((path) => path.startsWith('testCases'));

describe('a test that expects no output', () => {
  test('can be stored', () => {
    assert.deepEqual(errorsOn(Problem, [printed, silent]), []);
  });

  test('can have no input either, on a challenge and on a seeded copy of it', () => {
    assert.deepEqual(errorsOn(Problem, [{ input: '', expectedOutput: '42' }]), []);
    assert.deepEqual(errorsOn(VariantInstance, [{ input: '', expectedOutput: '42' }]), []);
  });

  test('is still different from a test that says nothing about its output', () => {
    assert.deepEqual(errorsOn(Problem, [{ input: '1' }]), ['testCases.0.expectedOutput']);
    assert.deepEqual(errorsOn(Problem, [{ expectedOutput: '1' }]), ['testCases.0.input']);
  });

  test('is accepted beside a test that expects something', () => {
    assert.equal(schemas.answeredTestCasesSchema.safeParse([printed, silent]).success, true);
  });

  test('cannot be what every test expects, however the nothing is spelled', () => {
    for (const nothing of ['', '\n', '  \n']) {
      const result = schemas.answeredTestCasesSchema.safeParse([{ ...silent, expectedOutput: nothing }, silent]);
      assert.equal(result.success, false, JSON.stringify(nothing));
      assert.equal(result.error.issues[0].message, schemas.NO_EXPECTED_OUTPUT_ERROR);
    }
  });

  test('is refused by the check button too, when every test expects it', () => {
    const body = { testCases: [silent, silent], referenceSolution: 'pass', referenceLanguage: 'python' };
    assert.equal(verifyTestsSchema.safeParse(body).error?.issues[0]?.message, schemas.NO_EXPECTED_OUTPUT_ERROR);
  });

  test('may be what every template of a seeded challenge says, to be filled in by execution', () => {
    assert.equal(schemas.stdinTestCasesSchema.safeParse([silent, silent]).success, true);
  });

  test('cannot be what every case of a stage expects either', async () => {
    const problem = { problemFormat: 'coding', gradingMode: 'stdin_stdout', language: 'python', enabledLanguages: ['python'] };
    const stage = {
      title: 'One', description: 'First', starterCode: { python: 'pass' }, referenceSolution: 'pass', referenceLanguage: 'python',
      testCases: [{ ...silent, hidden: false }, silent],
    };
    const result = await verifyStageDefinitions(problem, [stage]);
    assert.deepEqual(result, { ok: false, status: 400, error: schemas.NO_EXPECTED_OUTPUT_ERROR });
  });
});
