/**
 * Proof for a library problem's per-student variants (lib/seededVariants.ts).
 *
 * The seed file ships the variant as a spec in its `library` block, switched
 * off: the seeder strips the block and publishes open practice, where the app
 * keeps variants off anyway. An owner of a ranked challenge can switch the same
 * spec on. These tests run it the way the app would, with the app's own code
 * for the draw, the authoring checks and the build, and local Python in place
 * of the sandbox.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { applySlots, collectPlaceholders, materializeProblemForStudent, seededVariantsActive } from '../../lib/seededVariants.ts';
import { seededVariantsEditSchema, variantEditRefusal } from '../../lib/seededVariantAuthoring.ts';
import { stdinTestCasesSchema } from '../../lib/problemSchemas.ts';
import { buildVariantForStudent } from '../../lib/variantInstances.ts';
import { MAX_CASE_INPUT_BYTES, MIN_LARGE_INPUT_BYTES, firstFailure, inputBytes, loadLibraryProblem, runPython } from './checks.mjs';

const CHALLENGE = '507f1f77bcf86cd799439099';
const STUDENTS = ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', '507f1f77bcf86cd799439013'];

/** The ranked challenge an owner would have after pasting the variant spec in. */
function rankedChallenge(raw, enabled) {
  const { slots, statement, inputs } = raw.library.seededVariants;
  return {
    _id: CHALLENGE,
    problemFormat: 'coding',
    gradingMode: 'stdin_stdout',
    visibility: 'restricted',
    description: statement,
    testCases: inputs.map((input, index) => ({ input, expectedOutput: '', hidden: raw.testCases[index].hidden })),
    referenceSolution: raw.referenceSolution,
    referenceLanguage: raw.referenceLanguage,
    seededVariants: { enabled, slots },
  };
}

/** Stands in for lib/runner: the same request and result shapes, on local Python. */
async function localRunner({ programs }) {
  const results = [];
  for (const { code, stdin } of programs) {
    const run = await runPython(code, stdin);
    results.push({ stdout: run.stdout, stderr: run.stderr, exitCode: run.status, runtimeMs: 0, timedOut: false, compileError: false, outputLimited: false });
  }
  return results;
}

/** The structure of a JSON value with every number and string value dropped. */
function shape(value) {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
  return typeof value;
}

export function defineVariantSuite(slugs) {
  for (const slug of slugs) {
    test(`${slug}: variants ship switched off, and the published problem has no placeholders`, () => {
      const { raw, parsed } = loadLibraryProblem(slug);
      assert.equal(raw.library.seededVariants.enabled, false);
      assert.equal('seededVariants' in parsed, false);
      assert.equal(seededVariantsActive(rankedChallenge(raw, false)), false);
      for (const text of [parsed.statement, ...parsed.testCases.map((testCase) => testCase.input)]) {
        assert.deepEqual(collectPlaceholders(text), []);
      }
      // Switching the spec on for open practice is refused by the existing gate.
      const open = { ...rankedChallenge(raw, true), visibility: 'open' };
      assert.equal(seededVariantsActive(open), false);
      assert.equal(variantEditRefusal(open, {})?.status, 400);
    });

    test(`${slug}: a number the statement presents as fixed is the same in every case`, () => {
      const { statement, inputs } = loadLibraryProblem(slug).raw.library.seededVariants;
      for (const slot of collectPlaceholders(statement.split('Example input:')[0])) {
        const sentence = statement.split(/(?<=[.:])\s/).find((text) => text.includes(`{{${slot}}}`));
        if (/first (example|request log)/.test(sentence.replace(/\s+/g, ' '))) continue;
        for (const [index, input] of inputs.entries()) {
          assert.ok(input.includes(`"${slot}":{{${slot}}}`), `case ${index} does not use the ${slot} that the statement gives as fixed`);
        }
      }
    });

    test(`${slug}: an owner can switch the variants on for a ranked challenge`, () => {
      const { raw } = loadLibraryProblem(slug);
      const challenge = rankedChallenge(raw, true);
      assert.equal(seededVariantsEditSchema.safeParse(challenge.seededVariants).success, true);
      assert.equal(stdinTestCasesSchema.safeParse(challenge.testCases).success, true);
      assert.equal(variantEditRefusal(challenge, {}), null);
      assert.equal(seededVariantsActive(challenge), true);
    });

    test(`${slug}: every student gets a different dataset of the same shape, and different answers`, async () => {
      const { raw } = loadLibraryProblem(slug);
      const challenge = rankedChallenge(raw, true);
      const baseShapes = raw.testCases.map((testCase) => shape(JSON.parse(testCase.input)));
      const built = [];
      for (const student of STUDENTS) built.push(await buildVariantForStudent(challenge, student, { execute: localRunner }));

      for (const variant of built) {
        assert.deepEqual(collectPlaceholders(variant.description), []);
        assert.deepEqual(variant.testCases.map((testCase) => shape(JSON.parse(testCase.input))), baseShapes);
      }
      const large = raw.library.largeCases[0];
      for (const pick of [(v) => v.testCases[0].input, (v) => v.testCases[large].input, (v) => v.testCases[large].expectedOutput]) {
        // The published problem counts as one more dataset nobody should share.
        assert.equal(new Set([raw, ...built].map(pick)).size, STUDENTS.length + 1);
      }
      // Reopening the challenge gives the same student the same dataset.
      const again = materializeProblemForStudent(challenge, STUDENTS[0]);
      assert.deepEqual(again.testCases.map((testCase) => testCase.input), built[0].testCases.map((testCase) => testCase.input));
      for (const variant of built) {
        assert.notEqual(await firstFailure(raw.starterCode.python, variant.testCases), -1, 'the starter passes a variant');
        const hidden = variant.testCases.filter((testCase) => testCase.hidden);
        assert.notEqual(await firstFailure(raw.library.lazySolution, hidden), -1, 'a variant accepts the lazy wrong solution');
        assert.equal(await firstFailure(raw.referenceSolution, variant.testCases), -1);
      }
    });

    test(`${slug}: the reference runs cleanly at both ends of every slot's range`, async () => {
      const { raw } = loadLibraryProblem(slug);
      const { slots, inputs } = raw.library.seededVariants;
      for (const end of ['first', 'last']) {
        const values = Object.fromEntries(slots.map((slot) => {
          const last = slot.type === 'int' ? slot.min + Math.floor((slot.max - slot.min) / (slot.step ?? 1)) * (slot.step ?? 1) : slot.options.at(-1);
          return [slot.name, end === 'last' ? last : slot.min ?? slot.options[0]];
        }));
        for (const [index, template] of inputs.entries()) {
          const input = applySlots(template, values);
          const run = await runPython(raw.referenceSolution, input);
          assert.equal(run.status, 0, `case ${index} with the ${end} values: ${run.stderr.trim().split('\n').pop()}`);
          assert.ok(run.stdout.trim().length > 0);
          assert.ok(inputBytes({ input }) <= MAX_CASE_INPUT_BYTES);
          if (raw.library.largeCases.includes(index)) assert.ok(inputBytes({ input }) >= MIN_LARGE_INPUT_BYTES);
        }
      }
    });
  }
}
