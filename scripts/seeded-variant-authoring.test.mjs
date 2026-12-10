import test from 'node:test';
import assert from 'node:assert/strict';

import {
  seededVariantsEditSchema,
  variantEditRefusal,
  variantsInvalidatedBy,
  skipsReferenceVerification,
} from '../lib/seededVariantAuthoring.ts';

/**
 * The authoring side of seeded variants (spec 1). Everything that would
 * otherwise surface as a student unable to open a challenge, or as a student
 * graded against someone else's numbers, is refused here while the owner is
 * still editing.
 */

const SLOTS = [{ name: 'window', type: 'int', min: 2, max: 9 }];

const problem = (overrides = {}) => ({
  _id: '507f1f77bcf86cd799439099',
  problemFormat: 'coding',
  gradingMode: 'stdin',
  visibility: 'restricted',
  description: 'Allow {{window}} requests.',
  testCases: [{ input: '{{window}}\n', expectedOutput: '', hidden: false }],
  referenceSolution: 'print(input())',
  referenceLanguage: 'python',
  seededVariants: { enabled: true, slots: SLOTS },
  ...overrides,
});

test('the stored shape is validated before it reaches the database', () => {
  assert.equal(seededVariantsEditSchema.safeParse({ enabled: true, slots: SLOTS }).success, true);
  assert.equal(seededVariantsEditSchema.safeParse({ enabled: false, slots: [] }).success, true);
  assert.equal(seededVariantsEditSchema.safeParse({ enabled: true }).success, false, 'slots are required');
  assert.equal(
    seededVariantsEditSchema.safeParse({ enabled: true, slots: SLOTS, extra: 1 }).success,
    false,
    'unknown fields are rejected',
  );
  assert.equal(
    seededVariantsEditSchema.safeParse({ enabled: true, slots: [{ name: 'a', type: 'date' }] }).success,
    false,
  );
});

test('an edit that would leave a student unable to open the challenge is refused', () => {
  assert.equal(variantEditRefusal(problem(), {}), null);

  const typo = variantEditRefusal(problem(), { description: 'Allow {{windwo}} requests.' });
  assert.equal(typo.status, 400);
  assert.match(typo.body.error, /windwo/, 'a placeholder with no slot behind it must be caught while editing');

  const noSlots = variantEditRefusal(problem(), { seededVariants: { enabled: true, slots: [] } });
  assert.match(noSlots.body.error, /at least one slot|nothing/i);

  const noReference = variantEditRefusal(problem({ referenceSolution: undefined }), {
    seededVariants: { enabled: true, slots: SLOTS },
  });
  assert.match(noReference.body.error, /reference solution/i);
});

test('seeded variants cannot be switched on for a challenge that cannot vary', () => {
  const openPractice = variantEditRefusal(problem({ visibility: 'open' }), {
    seededVariants: { enabled: true, slots: SLOTS },
  });
  assert.match(openPractice.body.error, /open practice|ranked/i);

  const functionSignature = variantEditRefusal(problem({ gradingMode: 'function_signature' }), {
    seededVariants: { enabled: true, slots: SLOTS },
  });
  assert.match(functionSignature.body.error, /function/i);
});

test('switching seeded variants off is always allowed', () => {
  assert.equal(variantEditRefusal(problem(), { seededVariants: { enabled: false, slots: [] } }), null);
  assert.equal(variantEditRefusal(problem({ seededVariants: undefined }), {}), null);
});

test('an edit that changes what students were given invalidates their stored variants', () => {
  assert.equal(variantsInvalidatedBy(problem(), { description: 'Allow {{window}} per second.' }), true);
  assert.equal(variantsInvalidatedBy(problem(), { testCases: [{ input: '{{window}} 1\n', expectedOutput: '' }] }), true);
  assert.equal(variantsInvalidatedBy(problem(), { seededVariants: { enabled: true, slots: [{ name: 'window', type: 'int', min: 3, max: 9 }] } }), true);
  assert.equal(variantsInvalidatedBy(problem(), { seededVariants: { enabled: false, slots: [] } }), true);
  assert.equal(variantsInvalidatedBy(problem(), { title: 'New title' }), false);
  assert.equal(
    variantsInvalidatedBy(problem({ seededVariants: { enabled: false, slots: [] } }), { description: 'Plain.' }),
    false,
    'a challenge that never varied has no stored variants to drop',
  );
});

test('a seeded challenge skips the whole-challenge reference check', () => {
  // The stored expected outputs are templates, so running the reference against
  // them would always fail. Each student's variant is verified by execution when
  // it is built instead.
  assert.equal(skipsReferenceVerification(problem(), { testCases: [{ input: '{{window}}\n', expectedOutput: '' }] }), true);
  assert.equal(skipsReferenceVerification(problem({ seededVariants: undefined }), { testCases: [] }), false);
  assert.equal(
    skipsReferenceVerification(problem(), { seededVariants: { enabled: false, slots: [] }, testCases: [{ input: '4\n', expectedOutput: '4' }] }),
    false,
    'switching variants off in the same edit brings the ordinary check back',
  );
});
