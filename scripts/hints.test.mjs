import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HINT_TIER_DELAYS_SECONDS,
  HINT_TEXT_MAX_CHARS,
  MAX_HINT_TIERS,
  hintAvailability,
  hintsEditRefusal,
  hintsUnavailableReason,
  validateHintTiers,
} from '../lib/hints.ts';

/**
 * The hint bulb (spec 6): practice only, tiered, timed, recorded, and something
 * a company can switch off.
 *
 * Every rule here is enforced from the stored problem and the stored round, so
 * a client that asks for tier 3 ten seconds in is refused rather than obeyed.
 */

const practice = (overrides = {}) => ({
  _id: 'p1',
  visibility: 'open',
  problemType: 'company',
  postedByRole: 'hiring_manager',
  hints: {
    enabled: true,
    tiers: [
      { tier: 1, text: 'Think about what you have to remember as you walk the list.' },
      { tier: 2, text: 'A set answers "have I seen this before" in constant time.' },
      { tier: 3, text: 'Add each value to a set, then the answer is the size of the set.' },
    ],
  },
  ...overrides,
});

const start = new Date('2026-12-09T10:00:00.000Z');
const at = (seconds) => new Date(start.getTime() + seconds * 1000);
const round = (overrides = {}) => ({ startedAt: start, unlocked: [], ...overrides });

test('there are three tiers and each waits longer than the last', () => {
  assert.equal(MAX_HINT_TIERS, 3);
  assert.equal(HINT_TIER_DELAYS_SECONDS.length, MAX_HINT_TIERS);
  for (let index = 1; index < HINT_TIER_DELAYS_SECONDS.length; index += 1) {
    assert.ok(
      HINT_TIER_DELAYS_SECONDS[index] > HINT_TIER_DELAYS_SECONDS[index - 1],
      'a later tier must take longer to reach',
    );
  }
  assert.ok(HINT_TIER_DELAYS_SECONDS[0] >= 60, 'the first hint is not instant');
});

test('a hint exists only on a public practice problem', () => {
  assert.equal(hintsUnavailableReason(practice()), null);

  for (const [label, overrides] of [
    ['a mentor challenge', { problemType: 'mentor_challenge' }],
    ['a mentor-posted problem', { postedByRole: 'mentor' }],
    ['a share-coded problem', { shareCode: 'ABCDEFGH' }],
    ['a restricted problem', { visibility: 'restricted' }],
  ]) {
    assert.ok(hintsUnavailableReason(practice(overrides)), `hints must not exist on ${label}`);
  }
});

test('a timed problem has no hints, whatever its visibility says', () => {
  assert.ok(hintsUnavailableReason(practice({ timeLimit: 30 })), 'a clock means it is an assessment');
});

test('a company can switch the bulb off, and off is respected', () => {
  const off = practice({ hints: { enabled: false, tiers: practice().hints.tiers } });
  assert.ok(hintsUnavailableReason(off));
  assert.match(hintsUnavailableReason(off), /turned off|disabled|switched off/i);
});

test('a problem with no written hints has no bulb, rather than an empty one', () => {
  assert.ok(hintsUnavailableReason(practice({ hints: { enabled: true, tiers: [] } })));
  assert.ok(hintsUnavailableReason(practice({ hints: undefined })));
});

test('tier 1 is locked until its delay has passed, and says how long is left', () => {
  const early = hintAvailability(practice(), round(), at(HINT_TIER_DELAYS_SECONDS[0] - 30));
  assert.equal(early.tiers[0].unlocked, false);
  assert.equal(early.tiers[0].secondsLeft, 30);
  assert.equal(early.tiers[0].text, null, 'a locked hint never carries its text');

  const ready = hintAvailability(practice(), round(), at(HINT_TIER_DELAYS_SECONDS[0]));
  assert.equal(ready.tiers[0].unlocked, true);
  assert.equal(ready.tiers[0].secondsLeft, 0);
});

test('a hint the student has not taken is still withheld, even once its time has passed', () => {
  const available = hintAvailability(practice(), round(), at(HINT_TIER_DELAYS_SECONDS[2] + 10));
  for (const tier of available.tiers) {
    assert.equal(tier.unlocked, true, 'every tier is now takeable');
    assert.equal(tier.text, null, 'but the text comes only once it is taken');
  }
});

test('a taken hint carries its text, and the others still do not', () => {
  const taken = hintAvailability(practice(), round({ unlocked: [{ tier: 1, takenAt: at(200) }] }), at(300));
  assert.equal(taken.tiers[0].taken, true);
  assert.match(taken.tiers[0].text, /walk the list/);
  assert.equal(taken.tiers[1].taken, false);
  assert.equal(taken.tiers[1].text, null);
});

test('tiers are taken in order: tier 2 is refused while tier 1 is untaken', () => {
  const fresh = round();
  const late = at(HINT_TIER_DELAYS_SECONDS[2] + 600);
  assert.equal(hintAvailability(practice(), fresh, late).tiers[1].takeable, false, 'skipping a tier is refused');
  assert.equal(hintAvailability(practice(), fresh, late).tiers[0].takeable, true);

  const afterOne = round({ unlocked: [{ tier: 1, takenAt: at(200) }] });
  assert.equal(hintAvailability(practice(), afterOne, late).tiers[1].takeable, true);
  assert.equal(hintAvailability(practice(), afterOne, late).tiers[2].takeable, false);
});

test('a tier whose time has not come is not takeable even if the one before it was taken', () => {
  const afterOne = round({ unlocked: [{ tier: 1, takenAt: at(120) }] });
  const soon = hintAvailability(practice(), afterOne, at(HINT_TIER_DELAYS_SECONDS[1] - 1));
  assert.equal(soon.tiers[1].takeable, false);
  assert.equal(soon.tiers[1].secondsLeft, 1);
});

test('taking every hint is recorded as having taken every hint', () => {
  const all = round({
    unlocked: [{ tier: 1, takenAt: at(120) }, { tier: 2, takenAt: at(400) }, { tier: 3, takenAt: at(900) }],
  });
  const view = hintAvailability(practice(), all, at(1000));
  assert.equal(view.takenCount, 3);
  assert.ok(view.tiers.every((tier) => tier.taken));
});

test('a written hint set must be the tiers 1, 2 and 3, in order, with real text', () => {
  assert.equal(validateHintTiers(practice().hints.tiers), null);
  assert.equal(validateHintTiers([{ tier: 1, text: 'One is enough.' }]), null, 'fewer tiers is allowed');

  for (const [label, tiers] of [
    ['an out-of-order set', [{ tier: 2, text: 'Second.' }, { tier: 1, text: 'First.' }]],
    ['a gap', [{ tier: 1, text: 'First.' }, { tier: 3, text: 'Third.' }]],
    ['a duplicate', [{ tier: 1, text: 'First.' }, { tier: 1, text: 'Again.' }]],
    ['a tier zero', [{ tier: 0, text: 'Zeroth.' }]],
    ['too many tiers', [1, 2, 3, 4].map((tier) => ({ tier, text: `Hint ${tier}.` }))],
    ['blank text', [{ tier: 1, text: '   ' }]],
    ['an overlong hint', [{ tier: 1, text: 'x'.repeat(HINT_TEXT_MAX_CHARS + 1) }]],
  ]) {
    assert.ok(validateHintTiers(tiers), `not refused: ${label}`);
  }
});

test('authoring refuses a hint set on a challenge that could never show it', () => {
  assert.equal(hintsEditRefusal(practice(), { hints: { enabled: true, tiers: practice().hints.tiers } }), null);

  const onAnAssessment = hintsEditRefusal(practice({ shareCode: 'ABCDEFGH' }), {
    hints: { enabled: true, tiers: practice().hints.tiers },
  });
  assert.equal(onAnAssessment.status, 400);
  assert.match(onAnAssessment.body.error, /practice/i);

  // Switching the bulb off is always allowed, on any challenge.
  assert.equal(hintsEditRefusal(practice({ shareCode: 'ABCDEFGH' }), { hints: { enabled: false, tiers: [] } }), null);

  const badSet = hintsEditRefusal(practice(), { hints: { enabled: true, tiers: [{ tier: 3, text: 'Third.' }] } });
  assert.equal(badSet.status, 400);
});
