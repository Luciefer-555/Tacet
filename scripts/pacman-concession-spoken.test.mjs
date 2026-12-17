import test from 'node:test';
import assert from 'node:assert/strict';

import { satisfiesConcession } from '../lib/pacman/engine.ts';

/**
 * Speech-to-text writes numbers as words, so a figure has to count when it is
 * spoken. A word that only sounds like a quantity must still not count.
 */

const concedes = (id, text) => satisfiesConcession(id, text) !== '';

const SPOKEN = [
  'three thousand concurrent users',
  'twenty-five seconds',
  'sixteen lakhs',
  '16 lakh',
  'about two crores',
  'a lakh requests',
  'one crore requests',
  'a hundred thousand requests',
  'one second',
  'twelve hundred writes',
];

test('a spoken figure counts for both ghosts that ask for one', () => {
  for (const figure of SPOKEN) {
    assert.ok(concedes('tech', `it falls over at ${figure}`), `tech refused "${figure}"`);
    assert.ok(concedes('business', `the payer is ops, it is ${figure}`), `business refused "${figure}"`);
  }
});

const NOT_FIGURES = [
  'we will have a lot of users',
  'it costs a few things',
  'a few lakhs maybe',
  'lakhs of users',
  'thousands of requests',
  'nobody knows, no one has checked',
  'it is one of the teams',
  'that one is hard to say',
  'i am a hundred percent sure',
  'one hundred percent it will be fine',
  'often enough, honestly, someone else handles it',
];

test('a near miss is not a figure', () => {
  for (const text of NOT_FIGURES) {
    assert.equal(satisfiesConcession('tech', `the failure mode is bad, ${text}`), '', `tech accepted "${text}"`);
    assert.equal(satisfiesConcession('business', `the payer pays, ${text}`), '', `business accepted "${text}"`);
  }
});

test('the spoken surface forms are recognised', () => {
  assert.ok(concedes('tech', 'it will break at about 500 users'), 'break at');
  assert.ok(concedes('tech', 'the first thing that breaks is the pool at two hundred'), 'thing that breaks');
  assert.ok(concedes('business', 'we break even in nine months'), 'break even');
  assert.ok(concedes('business', 'breakeven is eighteen months'), 'breakeven');
});

test('a surface form without a figure still does not concede', () => {
  assert.equal(satisfiesConcession('tech', 'it will break at some point'), '');
  assert.equal(satisfiesConcession('business', 'we break even eventually'), '');
});

const BARE_SMALL = [
  'there are two sides to it',
  'one way or another',
  'no one has checked',
  'give me one or two of those',
  'it is one of three options',
  'ten out of ten, obviously',
];

test('a bare small number word is not a figure', () => {
  for (const text of BARE_SMALL) {
    assert.equal(satisfiesConcession('tech', `the failure mode is bad, ${text}`), '', `tech accepted "${text}"`);
    assert.equal(satisfiesConcession('business', `the payer pays, ${text}`), '', `business accepted "${text}"`);
  }
});

test('a small number word with a unit or magnitude is a figure', () => {
  for (const figure of ['two seconds', 'ten users', 'five percent', 'three rupees', 'one percent', 'two-three lakhs', 'nine hundred', 'eight ms', 'eleven']) {
    assert.ok(concedes('tech', `it falls over at ${figure}`), `tech refused "${figure}"`);
  }
});
