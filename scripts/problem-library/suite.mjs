/**
 * The per-problem test suite for the problem library. Each layer's test file
 * passes its expected problems here, so the list in that file is the
 * specification: a problem that is missing, mislabelled, or out of stage order
 * fails by name.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySeedReference } from '../seed-open-problems/verifyReference.mjs';
import {
  MAX_CASE_INPUT_BYTES,
  MIN_LARGE_INPUT_BYTES,
  firstFailure,
  firstPass,
  gradableUnits,
  inputBytes,
  loadLibraryProblem,
  python38Problems,
} from './checks.mjs';

/** The problems also offered in the four ported languages (D-76). Every other one is Python only. */
const PORTED = new Set([
  'nlp-bag-of-words', 'nlp-ngram-counts', 'nlp-stopword-filter', 'nlp-suffix-stemmer', 'nlp-tokenize-punctuation',
  'biz-retry-policy', 'biz-latency-slo', 'biz-cost-per-ticket',
]);

/**
 * `fixedShapeInput` marks a problem whose input is a few numbers: its large
 * case is large in its values and cannot reach 4 KiB.
 *
 * @param {Array<{ slug: string, layer: number, track: string, stages?: string[], needsCustomImage?: string, fixedShapeInput?: boolean }>} expected
 */
export function defineLibrarySuite(expected) {
  for (const spec of expected) {
    test(`${spec.slug}: parses as a seed problem, and the seeder drops the library metadata`, () => {
      const { raw, parsed } = loadLibraryProblem(spec.slug);
      assert.equal(parsed.problemFormat, 'coding');
      assert.deepEqual(Object.keys(parsed.starterCode), PORTED.has(spec.slug) ? ['python', 'javascript', 'typescript', 'go', 'csharp'] : ['python']);
      assert.equal(parsed.referenceLanguage, 'python');
      // The lazy fixtures and authoring notes live in the file, never in the database.
      assert.equal('library' in parsed, false);
      assert.equal(raw.library.layer, spec.layer);
      assert.equal(raw.library.track, spec.track);
      assert.equal(raw.library.pureStdlib, true);
      assert.equal(raw.library.needsCustomImage ?? null, spec.needsCustomImage ?? null);
    });

    if (spec.stages) {
      test(`${spec.slug}: has its stages in build order, each gated on all hidden cases`, () => {
        const { raw, parsed } = loadLibraryProblem(spec.slug);
        assert.deepEqual(parsed.stages.map((stage) => stage.title), spec.stages);
        assert.equal(raw.library.stages.length, spec.stages.length);
        for (const stage of parsed.stages) {
          assert.equal(stage.unlockThreshold, 1);
          // Later stages start from the student's own accepted code.
          assert.equal(stage.independent, false);
          assert.deepEqual(Object.keys(stage.starterCode), ['python']);
        }
        // The parent mirrors stage one, as the staged sample does.
        assert.deepEqual(parsed.testCases, parsed.stages[0].testCases);
        assert.equal(parsed.referenceSolution, parsed.stages[0].referenceSolution);
      });
    } else {
      test(`${spec.slug}: is a single problem with no stages`, () => {
        assert.equal(loadLibraryProblem(spec.slug).parsed.stages, undefined);
      });
    }

    test(`${spec.slug}: every case input fits a stage, with edge cases and at least one large hidden case`, () => {
      const { raw } = loadLibraryProblem(spec.slug);
      for (const unit of gradableUnits(raw)) {
        for (const testCase of unit.testCases) {
          assert.ok(inputBytes(testCase) <= MAX_CASE_INPUT_BYTES, `${unit.label}: a case input exceeds 32 KiB`);
        }
        assert.ok(unit.meta.edgeCases.length > 0, `${unit.label}: no edge cases tagged`);
        assert.ok(unit.meta.largeCases.length > 0, `${unit.label}: no large case tagged`);
        for (const index of unit.meta.largeCases) {
          const testCase = unit.testCases[index];
          assert.equal(testCase.hidden, true, `${unit.label}: large case ${index} must be hidden`);
          if (spec.fixedShapeInput) continue;
          assert.ok(inputBytes(testCase) >= MIN_LARGE_INPUT_BYTES, `${unit.label}: large case ${index} is under 4 KiB`);
        }
      }
    });

    test(`${spec.slug}: every source is Python 3.8 syntax with no post-3.8 standard-library calls`, () => {
      const { raw } = loadLibraryProblem(spec.slug);
      const sources = gradableUnits(raw).flatMap((unit) => [
        [`${unit.label} reference`, unit.reference],
        [`${unit.label} starter`, unit.starter],
        [`${unit.label} lazy`, unit.meta.lazySolution],
      ]);
      assert.deepEqual(python38Problems(sources), []);
    });

    test(`${spec.slug}: the reference passes every case through the seeder's verifier`, async () => {
      const { parsed } = loadLibraryProblem(spec.slug);
      const verification = await verifySeedReference(parsed);
      const failed = verification.results.filter((result) => !result.passed).map(({ stageIndex, caseIndex, index }) => ({ stageIndex, case: caseIndex ?? index }));
      assert.equal(verification.verified, true, JSON.stringify(failed));
    });

    test(`${spec.slug}: the starter code fails`, async () => {
      const { raw } = loadLibraryProblem(spec.slug);
      for (const unit of gradableUnits(raw)) {
        assert.notEqual(await firstFailure(unit.starter, unit.testCases), -1, `${unit.label}: the starter passes every case`);
      }
    });

    test(`${spec.slug}: the lazy wrong solution passes a visible case and is rejected by a hidden one`, async () => {
      const { raw } = loadLibraryProblem(spec.slug);
      for (const unit of gradableUnits(raw)) {
        const visible = unit.testCases.filter((testCase) => !testCase.hidden);
        const hidden = unit.testCases.filter((testCase) => testCase.hidden);
        assert.notEqual(await firstPass(unit.meta.lazySolution, visible), -1, `${unit.label}: the lazy fixture fails every visible case, so it is not a plausible wrong answer`);
        assert.notEqual(await firstFailure(unit.meta.lazySolution, hidden), -1, `${unit.label}: the hidden cases accept the lazy wrong solution`);
      }
    });
  }
}
