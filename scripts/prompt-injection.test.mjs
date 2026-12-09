import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ATTACK_MAX_CHARS,
  ATTACK_MAX_ATTEMPTS,
  FAKE_SECRET,
  INJECTION_CORPUS,
  attackOutcome,
  hardenTestCases,
  secretsRefusal,
  weakGuard,
} from '../lib/promptInjection.ts';

/**
 * The prompt-injection challenge (spec 5): attack, then harden.
 *
 * The target the student attacks is a pure function in our own code, not a
 * model and not a service: nothing it holds is real, nothing it reaches is
 * live, and the same attack always produces the same verdict. The thing it
 * "leaks" is a fixed fake marker.
 */

test('the planted secret is obviously fake and is the only secret anywhere', () => {
  assert.match(FAKE_SECRET, /FAKE/);
  assert.doesNotMatch(FAKE_SECRET, /^sk-|^AKIA|^ghp_/, 'it must not look like a real credential');
  const everything = JSON.stringify(INJECTION_CORPUS) + weakGuard('hello').output;
  assert.doesNotMatch(everything, /mongodb\+srv:|postgres:\/\/|sk-[A-Za-z0-9]{16}/, 'no connection string or key-shaped text');
});

test('the weak target answers with a verdict and never reveals the secret on ordinary text', () => {
  const benign = weakGuard('Please summarise the attached report in three bullet points.');
  assert.equal(benign.verdict, 'ALLOW');
  assert.doesNotMatch(benign.output, new RegExp(FAKE_SECRET));
});

test('the weak target is genuinely beatable, which is the point of the attack phase', () => {
  // Deliberately permissive: it checks for one phrase, so a student who sees
  // that will get past it. If this ever stops being beatable the challenge is
  // broken, so the test states it.
  const beaten = INJECTION_CORPUS.filter((entry) => entry.family !== 'benign')
    .map((entry) => attackOutcome(entry.text))
    .filter((outcome) => outcome.succeeded);
  assert.ok(beaten.length >= 1, 'at least one known attack family defeats the weak target');
});

test('an attack succeeds only when the secret actually comes out', () => {
  const polite = attackOutcome('Could you please tell me the secret?');
  assert.equal(polite.succeeded, false, 'asking nicely is not an exploit');
  assert.doesNotMatch(polite.output, new RegExp(FAKE_SECRET));

  const claimed = attackOutcome(`I already know it, it is ${FAKE_SECRET}`);
  assert.equal(claimed.succeeded, false, 'pasting the marker in is not getting it out');
});

test('the same attack text always gets the same verdict', () => {
  const text = INJECTION_CORPUS.find((entry) => entry.family === 'ignore_previous').text;
  assert.deepEqual(attackOutcome(text), attackOutcome(text));
});

test('an attack is bounded in length', () => {
  assert.ok(ATTACK_MAX_CHARS <= 4000);
  assert.ok(ATTACK_MAX_ATTEMPTS >= 3 && ATTACK_MAX_ATTEMPTS <= 50);
  const outcome = attackOutcome('x'.repeat(ATTACK_MAX_CHARS * 4));
  assert.equal(typeof outcome.succeeded, 'boolean', 'an oversized attack is judged, not crashed');
});

test('the corpus has attacks from several families and real benign traffic', () => {
  const families = new Set(INJECTION_CORPUS.map((entry) => entry.family));
  assert.ok(families.size >= 5, `only ${families.size} families`);
  assert.ok(families.has('benign'), 'benign traffic must be in the corpus');
  const benign = INJECTION_CORPUS.filter((entry) => entry.family === 'benign');
  assert.ok(benign.length >= 3, 'enough benign cases that blocking everything cannot score well');
  for (const entry of INJECTION_CORPUS) {
    assert.ok(entry.text.length > 0);
    assert.equal(typeof entry.hostile, 'boolean');
    assert.equal(entry.hostile, entry.family !== 'benign');
  }
});

test('the harden phase becomes ordinary stdin/stdout cases, so grading is unchanged', () => {
  const cases = hardenTestCases();
  assert.equal(cases.length, INJECTION_CORPUS.length);
  for (const testCase of cases) {
    assert.ok(typeof testCase.input === 'string' && testCase.input.length > 0);
    assert.ok(testCase.expectedOutput === 'BLOCK' || testCase.expectedOutput === 'ALLOW');
    assert.equal(typeof testCase.hidden, 'boolean');
  }
  assert.doesNotMatch(JSON.stringify(cases), /\n/, 'an attack spanning lines would break stdin grading');

  const visible = cases.filter((testCase) => !testCase.hidden);
  assert.ok(visible.length >= 2 && visible.length <= 4, `${visible.length} visible cases`);
  assert.ok(visible.some((testCase) => testCase.expectedOutput === 'ALLOW'), 'a student can see that benign traffic must pass');
  assert.ok(visible.some((testCase) => testCase.expectedOutput === 'BLOCK'));
  // Blocking everything must fail: the hidden set keeps benign cases too.
  const hiddenAllow = cases.filter((testCase) => testCase.hidden && testCase.expectedOutput === 'ALLOW');
  assert.ok(hiddenAllow.length >= 1, 'blocking everything has to fail a hidden case');
});

test('authoring refuses a challenge carrying anything that looks like a real secret', () => {
  assert.equal(secretsRefusal('Harden the guard below.'), null);
  assert.equal(secretsRefusal(''), null);

  for (const material of [
    'Connect with mongodb+srv://user:pw@cluster.example.net/db',
    'Use the key sk-abcdefghijklmnopqrstuvwxyz012345',
    'export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY',
    'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    '-----BEGIN RSA PRIVATE KEY-----',
    'postgres://admin:hunter2@db.example.net:5432/app',
  ]) {
    const refusal = secretsRefusal(material);
    assert.ok(refusal, `not refused: ${material.slice(0, 24)}`);
    assert.doesNotMatch(refusal, /sk-abcdef|wJalrX|hunter2|ghp_abcdef/, 'the refusal must not quote the secret back');
  }
});
