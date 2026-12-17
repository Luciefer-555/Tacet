import test from 'node:test';
import assert from 'node:assert/strict';

import { NIM_MODEL, pacmanGhostModelSettings, resetGhostThinkingWarning } from '../lib/nimClient.ts';

/**
 * The ghost's reasoning is off unless an operator turns it on.
 *
 * `off`, `false` and `0` say off; `on`, `true` and `1` say on. Anything else
 * gets the default, off, and warns once, naming the variable and never the
 * value: an operator who sees no warning assumes it took effect.
 */

const OFF = { chat_template_kwargs: { enable_thinking: false } };

test('unset or blank turns the reasoning off', () => {
  for (const env of [{}, { PACMAN_GHOST_THINKING: '' }, { PACMAN_GHOST_THINKING: '   ' }]) {
    assert.deepEqual(pacmanGhostModelSettings(env), { model: NIM_MODEL, ...OFF }, JSON.stringify(env));
  }
});

test('"off", "false" and "0" keep it off', () => {
  for (const value of ['off', 'false', '0', 'OFF', ' off ', 'False']) {
    assert.deepEqual(pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: value }), { model: NIM_MODEL, ...OFF }, value);
  }
});

test('"on", "true" and "1" turn the reasoning on', () => {
  for (const value of ['on', 'true', '1', 'ON', ' on ']) {
    assert.deepEqual(pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: value }), { model: NIM_MODEL }, value);
  }
});

test('an unrecognised value gets the default', () => {
  for (const value of ['yes', 'disabled', 'no', 'enabled']) {
    assert.deepEqual(pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: value }), { model: NIM_MODEL, ...OFF }, value);
  }
});

test('a mis-set value warns once, names the variable and never the value', () => {
  resetGhostThinkingWarning();
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: 'disabled' });
    pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: 'disabled' });
    pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: 'nonsense' });
  } finally {
    console.warn = original;
  }
  assert.equal(warnings.length, 1, `expected one warning, got ${warnings.length}`);
  assert.match(warnings[0], /PACMAN_GHOST_THINKING/, 'the warning does not name the variable');
  assert.ok(!/disabled|nonsense/.test(warnings[0]), `the warning leaked the value: ${warnings[0]}`);
});

test('a recognised value and an unset one never warn', () => {
  for (const env of [{}, ...['off', 'false', '0', 'on', 'true', '1'].map((v) => ({ PACMAN_GHOST_THINKING: v }))]) {
    resetGhostThinkingWarning();
    const warnings = [];
    const original = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      pacmanGhostModelSettings(env);
    } finally {
      console.warn = original;
    }
    assert.equal(warnings.length, 0, `${JSON.stringify(env)} warned`);
  }
});

test('the model override is independent of the thinking switch', () => {
  assert.deepEqual(
    pacmanGhostModelSettings({ PACMAN_GHOST_MODEL: 'example/ghost', PACMAN_GHOST_THINKING: 'off' }),
    { model: 'example/ghost', ...OFF },
  );
  // A blank or whitespace model is a mis-set variable, not a model name, and
  // must not blank the model on the request.
  assert.deepEqual(pacmanGhostModelSettings({ PACMAN_GHOST_MODEL: '   ' }), { model: NIM_MODEL, ...OFF });
});
