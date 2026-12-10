import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  MINIMUM_AGE,
  dateOfBirthSchema,
  ageOn,
  isAdult,
  ageGateRefusal,
  adultVerification,
} from '../lib/ageGate.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const NOW = new Date('2026-12-10T00:00:00Z');

test('the minimum age is eighteen', () => {
  assert.equal(MINIMUM_AGE, 18);
});

test('age is counted in whole years, and a birthday not yet reached does not count', () => {
  assert.equal(ageOn('2008-12-09', NOW), 18);
  assert.equal(ageOn('2008-12-10', NOW), 18, 'the eighteenth birthday itself counts');
  assert.equal(ageOn('2008-12-11', NOW), 17, 'a birthday later this month has not happened yet');
  assert.equal(ageOn('2009-01-05', NOW), 17);
});

test('a leap-day birth date is handled without throwing or gaining a year', () => {
  assert.equal(ageOn('2008-02-29', NOW), 18);
  assert.equal(ageOn('2009-02-29', NOW), 17, 'an invalid calendar date is still read as the day it rolls to');
});

test('eighteen today may register; seventeen may not', () => {
  assert.equal(isAdult('2008-12-10', NOW), true);
  assert.equal(isAdult('2008-12-11', NOW), false);
});

test('an unparseable or future date is refused rather than waved through', () => {
  assert.equal(isAdult('not-a-date', NOW), false);
  assert.equal(isAdult('', NOW), false);
  assert.equal(isAdult(null, NOW), false);
  assert.equal(isAdult('2030-01-01', NOW), false, 'a date in the future is not an age');
});

test('the refusal says why and what to do, and never guesses at the person', () => {
  const refusal = ageGateRefusal('2010-01-01', NOW);
  assert.equal(refusal.status, 403);
  assert.equal(refusal.code, 'AGE_REQUIREMENT_NOT_MET');
  assert.match(refusal.message, /18/);
  // It must not quote the date back, or state the age it worked out: the
  // refusal goes to whoever typed it, who may not be the person it describes.
  assert.ok(!refusal.message.includes('2010'));
  assert.ok(!/\b16\b|\b17\b/.test(refusal.message));
  assert.equal(ageGateRefusal('2000-01-01', NOW), null, 'an adult is not refused');
});

test('the schema accepts a plain calendar date and nothing else', () => {
  assert.equal(dateOfBirthSchema.safeParse('2004-07-19').success, true);
  assert.equal(dateOfBirthSchema.safeParse('19-07-2004').success, false);
  assert.equal(dateOfBirthSchema.safeParse('2004-07-19T10:00:00Z').success, false);
  assert.equal(dateOfBirthSchema.safeParse('2004-13-01').success, false);
  assert.equal(dateOfBirthSchema.safeParse(20040719).success, false);
});

test('what is stored is the answer to the check, not the date of birth', () => {
  const stored = adultVerification(NOW);
  assert.deepEqual(Object.keys(stored).sort(), ['adultVerifiedAt']);
  assert.equal(stored.adultVerifiedAt.toISOString(), NOW.toISOString());
});

test('the date of birth is never written to the user record', () => {
  const model = readFileSync(path.join(ROOT, 'models/user.ts'), 'utf8');
  for (const field of ['dateOfBirth', 'dob', 'birthDate', 'birthday']) {
    assert.ok(
      !new RegExp(`^\\s*${field}\\s*[:?]`, 'm').test(model),
      `${field} must not be a field on the user schema: only the result of the check is kept`
    );
  }
  assert.match(model, /adultVerifiedAt/);

  // And the register route must not pass it along to the document it creates.
  const route = readFileSync(path.join(ROOT, 'app/api/user/register/route.ts'), 'utf8');
  assert.ok(!/dateOfBirth\s*,/.test(route), 'the register route must not store the date of birth');
});
