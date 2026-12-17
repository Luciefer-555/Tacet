import test from 'node:test';
import assert from 'node:assert/strict';

import { NIM_MODEL, pacmanGhostModelSettings, resetGhostThinkingWarning } from '../lib/nimClient.ts';

/**
 * What counts as "turn the reasoning off".
 *
 * `off` is the canonical value and the one the runbook documents. `false` and
 * `0` are accepted because an operator who has written a dozen other boolean
 * env vars will reach for them, and a setting that silently means its opposite
 * is worse than one that is strict about spelling.
 *
 * Anything else leaves the reasoning on, because the safe reading of a value
 * nobody recognises is "change nothing". It warns once, naming the variable and
 * never the value: a mis-set variable is a configuration mistake, and an
 * operator who sees no warning assumes it took effect.
 */

const OFF = { chat_template_kwargs: { enable_thinking: false } };

test('unset leaves the shared model and the reasoning alone', () => {
  assert.deepEqual(pacmanGhostModelSettings({}), { model: NIM_MODEL });
});

test('the canonical value turns the reasoning off', () => {
  assert.deepEqual(pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: 'off' }), { model: NIM_MODEL, ...OFF });
});

test('"false" and "0" are accepted as aliases', () => {
  for (const value of ['false', '0']) {
    assert.deepEqual(
      pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: value }),
      { model: NIM_MODEL, ...OFF },
      `${value} did not turn the reasoning off`,
    );
  }
});

test('spelling and padding do not decide behaviour', () => {
  for (const value of ['OFF', ' off ', 'False', '  0']) {
    assert.deepEqual(
      pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: value }),
      { model: NIM_MODEL, ...OFF },
      `${JSON.stringify(value)} was not read as off`,
    );
  }
});

test('an unrecognised value leaves the reasoning on', () => {
  for (const value of ['on', 'true', '1', 'yes', 'disabled', 'no']) {
    assert.deepEqual(
      pacmanGhostModelSettings({ PACMAN_GHOST_THINKING: value }),
      { model: NIM_MODEL },
      `${value} changed behaviour`,
    );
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
  for (const env of [{}, { PACMAN_GHOST_THINKING: 'off' }, { PACMAN_GHOST_THINKING: 'false' }, { PACMAN_GHOST_THINKING: '0' }]) {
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
  assert.deepEqual(pacmanGhostModelSettings({ PACMAN_GHOST_MODEL: '   ' }), { model: NIM_MODEL });
});
