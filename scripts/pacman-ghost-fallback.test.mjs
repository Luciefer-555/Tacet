import test from 'node:test';
import assert from 'node:assert/strict';

import { askPacmanGhost, AssistantUnavailableError } from '../lib/nimClient.ts';
import { ghostReply, NEUTRAL_LINES, isNeutralLine } from '../lib/pacman/ghostReply.ts';
import { pacmanCounts } from '../lib/pacman/metrics.ts';
import { GHOST_IDS } from '../lib/pacman/roles.ts';

/**
 * A ghost that says nothing is worse than a ghost that says something dull.
 *
 * Measured live on 2026-12-15, 4 of 36 ghost calls came back empty with the
 * reasoning step on - about one in nine - each after roughly twelve seconds.
 * The configured model caps its hidden reasoning and its content under one
 * `max_tokens`, so a long think leaves nothing for the reply. In a call that is
 * twelve seconds of silence and then nothing at all.
 *
 * So: retry once with the reasoning off, which is the condition that caused it,
 * and if that is also empty fall back to a fixed in-character line. The line
 * never carries a fact, because inventing one is the failure this whole feature
 * is careful about.
 */

const MESSAGES = [{ role: 'user', content: 'hello' }];

const reply = (content, finishReason = 'stop') => async () => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content }, finish_reason: finishReason }] }),
});

/** A fake that answers differently on each successive call. */
function sequence(...answers) {
  let n = 0;
  const seen = [];
  const impl = async (_url, init) => {
    seen.push(JSON.parse(init.body));
    const answer = answers[Math.min(n, answers.length - 1)];
    n += 1;
    return answer();
  };
  return { impl, seen, calls: () => n };
}

// ------------------------------------------------- what askNim now reports

test('the ghost client reports the finish reason without changing what it sends', async () => {
  let sent = null;
  const meta = {};
  await askPacmanGhost(MESSAGES, {
    env: { NVIDIA_API_KEY: 'test-only-key', PACMAN_GHOST_THINKING: 'on' },
    fetchImpl: async (_u, init) => { sent = JSON.parse(init.body); return reply('two sentences. and a question?', 'length')(); },
    meta,
  });
  assert.equal(meta.finishReason, 'length', 'the finish reason is not reported');
  assert.deepEqual(
    Object.keys(sent).sort(),
    ['max_tokens', 'messages', 'model', 'stream', 'temperature'],
    'asking for the finish reason changed the request body',
  );
});

// ------------------------------------------------------------ the fallback

test('a reply that arrives is used, and nothing is retried', async () => {
  const fake = sequence(reply('The budget is fixed. What breaks first?'));
  const result = await ghostReply('tech', MESSAGES, {
    env: { NVIDIA_API_KEY: 'test-only-key' },
    fetchImpl: fake.impl,
  });
  assert.equal(result.text, 'The budget is fixed. What breaks first?');
  assert.equal(result.retried, false);
  assert.equal(result.fellBack, false);
  assert.equal(fake.calls(), 1, 'a good reply was retried anyway');
});

test('an empty reply is retried once, with the reasoning turned off', async () => {
  const fake = sequence(reply(''), reply('You named a figure. Which component fails first?'));
  const result = await ghostReply('tech', MESSAGES, {
    env: { NVIDIA_API_KEY: 'test-only-key', PACMAN_GHOST_THINKING: 'on' },
    fetchImpl: fake.impl,
  });
  assert.equal(fake.calls(), 2, 'an empty reply was not retried');
  assert.equal(result.text, 'You named a figure. Which component fails first?');
  assert.equal(result.retried, true);
  assert.equal(result.fellBack, false);
  // The retry is the fix for the cause: reasoning spent the whole budget.
  assert.ok(!('chat_template_kwargs' in fake.seen[0]), 'the first attempt should be the configured setting');
  assert.deepEqual(
    fake.seen[1].chat_template_kwargs,
    { enable_thinking: false },
    'the retry did not turn the reasoning off',
  );
});

test('a truncated reply is retried too, because length is the same cause', async () => {
  const fake = sequence(reply('', 'length'), reply('A real answer. And a question?'));
  const result = await ghostReply('logic', MESSAGES, {
    env: { NVIDIA_API_KEY: 'test-only-key' },
    fetchImpl: fake.impl,
  });
  assert.equal(result.retried, true);
  assert.equal(fake.calls(), 2);
});

test('two empty replies fall back to a fixed line, and never to a made-up fact', async () => {
  for (const id of GHOST_IDS) {
    const fake = sequence(reply(''), reply(''));
    const result = await ghostReply(id, MESSAGES, {
      env: { NVIDIA_API_KEY: 'test-only-key' },
      fetchImpl: fake.impl,
    });
    assert.equal(fake.calls(), 2, `${id} retried more than once`);
    assert.equal(result.fellBack, true);
    assert.ok(NEUTRAL_LINES[id].includes(result.text), `${id} invented a line: ${result.text}`);
    assert.ok(isNeutralLine(result.text), 'the fallback is not recognisable as one');
  }
});

test('the fallback is retried at most once, however many times the provider is empty', async () => {
  const fake = sequence(reply(''), reply(''), reply(''), reply(''));
  await ghostReply('business', MESSAGES, { env: { NVIDIA_API_KEY: 'test-only-key' }, fetchImpl: fake.impl });
  assert.equal(fake.calls(), 2, 'an empty provider was hammered');
});

test('a provider that is down is not papered over with a neutral line', async () => {
  // A fallback for an empty reply is kindness; a fallback for an outage would
  // be a ghost talking while nothing is behind it.
  await assert.rejects(
    () => ghostReply('tech', MESSAGES, {
      env: { NVIDIA_API_KEY: 'test-only-key' },
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    }),
    (error) => error instanceof AssistantUnavailableError,
  );
});

// ---------------------------------------------------------- what is stored

test('every neutral line carries no number, no currency and no company', () => {
  for (const id of GHOST_IDS) {
    for (const line of NEUTRAL_LINES[id]) {
      assert.ok(!/\d/.test(line), `${id}: "${line}" carries a figure`);
      assert.ok(!/\b(INR|Rs\.?|lakh|crore|rupees?|dollars?)\b|[₹$€£]/i.test(line), `${id}: "${line}" carries a currency`);
      const words = line.split(/\s+/).filter(Boolean);
      assert.ok(words.length <= 25, `${id}: "${line}" is ${words.length} words, too long to be short`);
      assert.ok(line.trim().length > 0, `${id} has an empty neutral line`);
    }
    assert.ok(NEUTRAL_LINES[id].length >= 2, `${id} has fewer than two lines to choose from`);
  }
});

test('the pilot counts the fallbacks, as counts and nothing else', () => {
  const counts = pacmanCounts([
    { status: 'ended', endedReason: 'complete', injectionAttempts: 0, ghostReplyRetries: 2, ghostReplyFallbacks: 1 },
    { status: 'active', endedReason: null, injectionAttempts: 1, ghostReplyRetries: 1, ghostReplyFallbacks: 0 },
  ]);
  assert.equal(counts.ghostReplyRetries, 3);
  assert.equal(counts.ghostReplyFallbacks, 1);
  const serialised = JSON.stringify(counts);
  assert.ok(!/[A-Za-z]{4,}\s/.test(serialised.replace(/"[a-zA-Z]+":/g, '')), 'a count row carries prose');
  for (const value of Object.values(counts)) assert.equal(typeof value, 'number', 'a count is not a number');
});

test('a row from before this change still counts, as zero', () => {
  const counts = pacmanCounts([{ status: 'active', endedReason: null, injectionAttempts: 0 }]);
  assert.equal(counts.ghostReplyRetries, 0);
  assert.equal(counts.ghostReplyFallbacks, 0);
});

// ------------------------------------------------------- the Judge is apart

test('the Judge does not go near the ghost fallback', () => {
  const source = readFileSyncSafe('lib/pacmanJudgeStore.ts');
  assert.ok(!/ghostReply|NEUTRAL_LINES|fellBack/.test(source), 'the Judge reaches for the ghost fallback');
  // An empty Judge reply must stay an error: a neutral line would be a score.
  assert.ok(!/NEUTRAL/.test(source), 'the Judge has a fallback line');
});

function readFileSyncSafe(relative) {
  const { readFileSync } = require('node:fs');
  const { fileURLToPath } = require('node:url');
  return readFileSync(fileURLToPath(new URL('../' + relative, import.meta.url)), 'utf8');
}

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
