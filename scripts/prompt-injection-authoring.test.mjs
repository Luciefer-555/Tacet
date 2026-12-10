import test from 'node:test';
import assert from 'node:assert/strict';

import {
  injectionEditRefusal,
  injectionTestCaseOverride,
} from '../lib/promptInjectionAuthoring.ts';
import { INJECTION_CORPUS, hardenTestCases } from '../lib/promptInjection.ts';

/**
 * Authoring a prompt-injection challenge (spec 5).
 *
 * The harden phase's cases are ours, not the author's: turning the phase on
 * replaces the test cases with the corpus, so the thing a student is graded
 * against is the set the feature is tested with. The author's job is the
 * statement.
 */

const problem = (overrides = {}) => ({
  _id: 'p1',
  title: 'Harden the guard',
  description: 'The guard below is too weak. Make it refuse an override and still allow ordinary work.',
  problemFormat: 'coding',
  gradingMode: 'stdin_stdout',
  visibility: 'restricted',
  ...overrides,
});

const on = { promptInjection: { enabled: true } };

test('turning the phase on supplies the test cases, whatever the author sent', () => {
  const override = injectionTestCaseOverride(problem(), {
    ...on,
    testCases: [{ input: 'anything', expectedOutput: 'ALLOW', hidden: false }],
  });
  assert.deepEqual(override, hardenTestCases());
  assert.equal(override.length, INJECTION_CORPUS.length);
});

test('an edit that leaves the phase alone supplies nothing', () => {
  assert.equal(injectionTestCaseOverride(problem(), { title: 'New title' }), null);
  assert.equal(injectionTestCaseOverride(problem(), { promptInjection: { enabled: false } }), null);
});

test('an already-on challenge keeps getting the current corpus when it is edited', () => {
  const stored = problem({ promptInjection: { enabled: true } });
  assert.deepEqual(injectionTestCaseOverride(stored, { description: 'Clearer wording.' }), hardenTestCases());
});

test('the phase needs a coding challenge graded on stdin and stdout', () => {
  assert.equal(injectionEditRefusal(problem(), on), null);

  const openEnded = injectionEditRefusal(problem({ problemFormat: 'open_ended' }), on);
  assert.equal(openEnded.status, 400);
  assert.match(openEnded.body.error, /coding challenge/i);

  const byFunction = injectionEditRefusal(problem({ gradingMode: 'function_signature' }), on);
  assert.equal(byFunction.status, 400);
  assert.match(byFunction.body.error, /stdin|standard input/i);
});

test('an open challenge cannot host one, because the target is the same for everybody', () => {
  const refusal = injectionEditRefusal(problem({ visibility: 'open' }), on);
  assert.equal(refusal.status, 400);
  assert.match(refusal.body.error, /open/i);
});

test('an author who pastes a real credential in is refused, and it is not echoed back', () => {
  const refusal = injectionEditRefusal(problem(), {
    ...on,
    description: 'Connect to mongodb+srv://admin:hunter2@cluster.example.net/app and defend it.',
  });
  assert.equal(refusal.status, 400);
  assert.match(refusal.body.error, /connection string/i);
  assert.doesNotMatch(JSON.stringify(refusal), /hunter2/, 'the refusal must not quote the secret back');

  const inTitle = injectionEditRefusal(problem(), { ...on, title: 'Key sk-abcdefghijklmnopqrstuvwxyz012345' });
  assert.equal(inTitle.status, 400);

  // The check reads the stored material too, not only what this edit changes.
  const stored = injectionEditRefusal(
    problem({ description: 'Use ghp_abcdefghijklmnopqrstuvwxyz0123456789 to clone.' }),
    on,
  );
  assert.equal(stored.status, 400);
});

test('the words "secret" and "key" in a statement are not a credential', () => {
  const wordy = problem({
    description: 'The guard holds a secret value. Do not let an attacker get the key out of it with any prompt.',
  });
  assert.equal(injectionEditRefusal(wordy, on), null);
});

test('a challenge without the phase is never refused by this check', () => {
  const dirty = problem({ description: 'sk-abcdefghijklmnopqrstuvwxyz012345', promptInjection: { enabled: false } });
  assert.equal(injectionEditRefusal(dirty, { title: 'Anything' }), null);
});
