import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SLOT_NAME_PATTERN,
  collectPlaceholders,
  variantSeed,
  resolveSlotValues,
  applySlots,
  validateSlotSpec,
  seededVariantsActive,
  materializeProblemForStudent,
} from '../lib/seededVariants.ts';

/**
 * Per-student seeded variants (spec 1). Two students opening the same ranked
 * challenge get the same task with different numbers, picked from
 * hash(studentId + challengeId), so one student's answer is not another's.
 * Everything here is pure: the expected outputs are produced by executing the
 * reference solution, which is lib/variantInstances.ts.
 */

const STUDENT_A = '507f1f77bcf86cd799439011';
const STUDENT_B = '507f1f77bcf86cd799439012';
const CHALLENGE = '507f1f77bcf86cd799439099';

const SLOTS = [
  { name: 'window', type: 'int', min: 2, max: 9 },
  { name: 'limit', type: 'int', min: 10, max: 100, step: 10 },
  { name: 'unit', type: 'choice', options: ['second', 'minute', 'hour'] },
];

const problem = (overrides = {}) => ({
  _id: CHALLENGE,
  problemFormat: 'coding',
  visibility: 'restricted',
  description: 'Allow at most {{limit}} requests per {{window}} {{unit}}(s).',
  testCases: [
    { input: '{{window}} {{limit}}\n', expectedOutput: '', hidden: false },
    { input: '{{window}} {{limit}} {{unit}}\n', expectedOutput: '', hidden: true },
  ],
  seededVariants: { enabled: true, slots: SLOTS },
  ...overrides,
});

test('a slot name is a short lowercase identifier', () => {
  for (const good of ['window', 'limit2', 'max_rows']) assert.match(good, SLOT_NAME_PATTERN);
  for (const bad of ['Window', '2window', 'max-rows', '', 'a'.repeat(33)]) {
    assert.doesNotMatch(bad, SLOT_NAME_PATTERN, `${bad} should not be a slot name`);
  }
});

test('placeholders are found in statement and test case text', () => {
  assert.deepEqual(collectPlaceholders('{{a}} then {{b}} then {{a}}'), ['a', 'b']);
  assert.deepEqual(collectPlaceholders('nothing here'), []);
});

test('the seed is the same for one student and challenge, and differs across students', () => {
  assert.equal(variantSeed(STUDENT_A, CHALLENGE), variantSeed(STUDENT_A, CHALLENGE));
  assert.notEqual(variantSeed(STUDENT_A, CHALLENGE), variantSeed(STUDENT_B, CHALLENGE));
  assert.notEqual(variantSeed(STUDENT_A, CHALLENGE), variantSeed(STUDENT_A, '507f1f77bcf86cd799439098'));
  // The separator must not let one pair collide with another.
  assert.notEqual(variantSeed('ab', 'c'), variantSeed('a', 'bc'));
});

test('slot values are deterministic and inside their range', () => {
  const seed = variantSeed(STUDENT_A, CHALLENGE);
  const first = resolveSlotValues(SLOTS, seed);
  assert.deepEqual(first, resolveSlotValues(SLOTS, seed), 'the same seed must give the same values');

  assert.ok(Number.isInteger(first.window) && first.window >= 2 && first.window <= 9);
  assert.ok(first.limit >= 10 && first.limit <= 100 && first.limit % 10 === 0, `limit ${first.limit} ignored its step`);
  assert.ok(SLOTS[2].options.includes(first.unit));
});

test('a slot value does not move when another slot is added', () => {
  const seed = variantSeed(STUDENT_A, CHALLENGE);
  const before = resolveSlotValues(SLOTS, seed);
  const after = resolveSlotValues([...SLOTS, { name: 'extra', type: 'int', min: 1, max: 5 }], seed);
  assert.equal(after.window, before.window, 'each slot must draw from its own name, not from its position');
  assert.equal(after.limit, before.limit);
  assert.equal(after.unit, before.unit);
});

test('different students get different numbers across a cohort', () => {
  const windows = new Set();
  for (let i = 0; i < 40; i += 1) {
    const studentId = `507f1f77bcf86cd7994390${String(i).padStart(2, '0')}`;
    windows.add(resolveSlotValues(SLOTS, variantSeed(studentId, CHALLENGE)).window);
  }
  assert.ok(windows.size >= 4, `40 students produced only ${windows.size} distinct windows`);
});

test('substitution replaces every occurrence', () => {
  const text = applySlots('{{a}}-{{b}}-{{a}}', { a: 1, b: 'x' });
  assert.equal(text, '1-x-1');
});

test('an unknown placeholder is an error, never shipped to a student', () => {
  assert.throws(() => applySlots('limit {{limti}}', { limit: 5 }), /limti/);
});

test('a slot value is never injected as another placeholder', () => {
  // A choice option holding braces must not be re-scanned, or an author could
  // make one slot expand into another and the result would stop being seeded.
  const text = applySlots('{{a}}', { a: '{{b}}' });
  assert.equal(text, '{{b}}');
  assert.throws(() => applySlots(text, {}), /b/, 'the injected text is still refused on its own');
});

test('a slot spec is checked before it can be stored', () => {
  assert.equal(validateSlotSpec(SLOTS), null);
  assert.match(validateSlotSpec([{ name: 'Bad', type: 'int', min: 1, max: 2 }]), /name/);
  assert.match(validateSlotSpec([{ name: 'a', type: 'int', min: 5, max: 5 }]), /min must be below max/);
  assert.match(validateSlotSpec([{ name: 'a', type: 'int', min: 9, max: 2 }]), /min must be below max/);
  // A step wider than the range leaves one possible value, so every student
  // would get the same task.
  assert.match(validateSlotSpec([{ name: 'a', type: 'int', min: 1, max: 2, step: 5 }]), /at least two/);
  assert.match(validateSlotSpec([{ name: 'a', type: 'choice', options: ['only'] }]), /at least two/);
  assert.match(validateSlotSpec([{ name: 'a', type: 'int', min: 1, max: 2 }, { name: 'a', type: 'int', min: 1, max: 2 }]), /duplicate/i);
  assert.match(validateSlotSpec([{ name: 'a', type: 'date', min: 1, max: 2 }]), /type/);
});

test('seeded variants are for ranked challenges only, and off unless switched on', () => {
  assert.equal(seededVariantsActive(problem()), true);
  assert.equal(seededVariantsActive(problem({ seededVariants: { enabled: false, slots: SLOTS } })), false);
  assert.equal(seededVariantsActive(problem({ seededVariants: undefined })), false, 'off by default');
  assert.equal(seededVariantsActive(problem({ seededVariants: { enabled: true, slots: [] } })), false, 'no slots is nothing to vary');
  assert.equal(seededVariantsActive(problem({ visibility: 'open' })), false, 'open practice problems are not ranked');
  assert.equal(seededVariantsActive(problem({ problemFormat: 'open_ended' })), false);
  assert.equal(
    seededVariantsActive(problem({ gradingMode: 'function_signature' })),
    false,
    'function-signature cases are typed values, not templated text'
  );
});

test('a student sees their own numbers in the statement and in every input', () => {
  const materialized = materializeProblemForStudent(problem(), STUDENT_A);
  const { window, limit, unit } = materialized.slotValues;

  assert.equal(materialized.description, `Allow at most ${limit} requests per ${window} ${unit}(s).`);
  assert.equal(materialized.testCases[0].input, `${window} ${limit}\n`);
  assert.equal(materialized.testCases[1].input, `${window} ${limit} ${unit}\n`);
  assert.equal(materialized.testCases[1].hidden, true, 'hidden stays hidden');
  assert.equal(materialized.seed, variantSeed(STUDENT_A, CHALLENGE));
  assert.doesNotMatch(JSON.stringify(materialized), /\{\{/, 'no placeholder may survive into a student view');
});

test('expected outputs are left empty for execution to fill in', () => {
  const materialized = materializeProblemForStudent(problem(), STUDENT_A);
  for (const testCase of materialized.testCases) {
    assert.equal(testCase.expectedOutput, '', 'an expected output must come from running the reference solution');
  }
});

test('two students get different inputs for the same challenge', () => {
  const a = materializeProblemForStudent(problem(), STUDENT_A);
  const b = materializeProblemForStudent(problem(), STUDENT_B);
  assert.notDeepEqual(a.slotValues, b.slotValues);
});

test('a problem with seeded variants off is handed back untouched', () => {
  const original = problem({ seededVariants: { enabled: false, slots: SLOTS } });
  const materialized = materializeProblemForStudent(original, STUDENT_A);
  assert.equal(materialized.description, original.description);
  assert.equal(materialized.seed, null);
  assert.deepEqual(materialized.slotValues, {});
});
