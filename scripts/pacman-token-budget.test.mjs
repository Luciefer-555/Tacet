/**
 * The output budget, and why it is not the shared one.
 *
 * The configured NIM model is a reasoning model: it spends hidden reasoning
 * tokens before it emits a single character of content, and `max_tokens` caps
 * the two together. Measured against the live endpoint on 2026-12-10, a ghost
 * reply needs about 300 reasoning tokens and the Judge about 1,700. At the
 * shared 512 budget both come back with `finish_reason: "length"` and an empty
 * string, which `askNim` correctly reports as unavailable.
 *
 * The whole feature passed its tests in that state, because the tests answer
 * from a fake NIM that returns content immediately. These tests exist so the
 * budget cannot quietly drift back under what the real model needs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { askNim } from '../lib/nimClient.ts';
import { ASSISTANT_MAX_OUTPUT_TOKENS } from '../lib/aiRound.ts';
import { GHOST_REPLY_MAX_TOKENS, JUDGE_MAX_TOKENS } from '../lib/pacman/config.ts';

function capture() {
  const sent = [];
  return {
    sent,
    fetchImpl: async (url, init) => {
      sent.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'A reply. A second sentence.' } }] }) };
    },
  };
}

const ENV = { NVIDIA_API_KEY: 'test-only', NVIDIA_NIM_URL: 'http://127.0.0.1:1/v1/chat/completions' };
const MESSAGES = [{ role: 'user', content: 'hello' }];

test('askNim asks for the shared budget by default', async () => {
  const { sent, fetchImpl } = capture();
  await askNim(MESSAGES, { env: ENV, fetchImpl });
  assert.equal(sent[0].max_tokens, ASSISTANT_MAX_OUTPUT_TOKENS);
});

test('askNim honours a caller-supplied budget', async () => {
  const { sent, fetchImpl } = capture();
  await askNim(MESSAGES, { env: ENV, fetchImpl, maxTokens: 2048 });
  assert.equal(sent[0].max_tokens, 2048);
});

test('a nonsense budget falls back to the shared one rather than to zero', async () => {
  for (const bad of [0, -1, Number.NaN]) {
    const { sent, fetchImpl } = capture();
    await askNim(MESSAGES, { env: ENV, fetchImpl, maxTokens: bad });
    assert.equal(sent[0].max_tokens, ASSISTANT_MAX_OUTPUT_TOKENS, `budget ${bad}`);
  }
});

test('the ghost budget clears the reasoning cost measured against the live model', () => {
  // A ghost reply spent ~300 reasoning tokens and ~180 characters of content.
  assert.ok(GHOST_REPLY_MAX_TOKENS >= 1024, `ghost budget is ${GHOST_REPLY_MAX_TOKENS}`);
});

test('the judge budget clears its own, much larger, reasoning cost', () => {
  // The Judge spent ~1,659 reasoning tokens before emitting its JSON.
  assert.ok(JUDGE_MAX_TOKENS >= 3000, `judge budget is ${JUDGE_MAX_TOKENS}`);
  assert.ok(JUDGE_MAX_TOKENS > GHOST_REPLY_MAX_TOKENS);
});

test('both budgets are above the shared one, which is too small for this model', () => {
  assert.ok(GHOST_REPLY_MAX_TOKENS > ASSISTANT_MAX_OUTPUT_TOKENS);
  assert.ok(JUDGE_MAX_TOKENS > ASSISTANT_MAX_OUTPUT_TOKENS);
});

test('the round asks for the ghost budget, not the default', () => {
  const source = readFileSync(new URL('../lib/pacmanStore.ts', import.meta.url), 'utf8');
  assert.ok(/GHOST_REPLY_MAX_TOKENS/.test(source), 'pacmanStore does not pass a ghost budget');
  assert.ok(/maxTokens:\s*GHOST_REPLY_MAX_TOKENS/.test(source), 'the budget is imported but not passed');
});

test('the calibration runner asks for the judge budget', () => {
  const source = readFileSync(new URL('./pacman-calibration.mjs', import.meta.url), 'utf8');
  assert.ok(/maxTokens:\s*JUDGE_MAX_TOKENS/.test(source), 'the calibration does not pass the judge budget');
});

test('the Judge is given longer than a candidate-facing call', async () => {
  const { JUDGE_TIMEOUT_MS } = await import('../lib/pacman/config.ts');
  // A reply of 1,300-1,700 reasoning tokens does not reliably arrive inside the
  // shared 20-second timeout: one call in three aborted during the first live
  // calibration, which cost that run its best transcript.
  assert.ok(JUDGE_TIMEOUT_MS >= 60_000, `judge timeout is ${JUDGE_TIMEOUT_MS}`);
});

test('the calibration runner waits the judge timeout', () => {
  const source = readFileSync(new URL('./pacman-calibration.mjs', import.meta.url), 'utf8');
  assert.ok(/timeoutMs:\s*JUDGE_TIMEOUT_MS/.test(source), 'the calibration keeps the short default timeout');
});
