import test from 'node:test';
import assert from 'node:assert/strict';

import { AssistantUnavailableError, askNim, NIM_MODEL } from '../lib/nimClient.ts';
import { ASSISTANT_MAX_OUTPUT_TOKENS } from '../lib/aiRound.ts';

/**
 * The assistant's only outbound call (spec 4): NVIDIA NIM, directly, from one
 * thin function. No ranking service, no AutoGen. It fails closed — with no key
 * or no network the student is told the assistant is unavailable, and nothing
 * is logged as if it had answered.
 */

const messages = [
  { role: 'system', content: 'you are a tutor' },
  { role: 'user', content: 'why does my loop never end?' },
];

const okResponse = (content = 'Because nothing changes the counter.') => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
  text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
});

test('with no API key the assistant is unavailable, and nothing is sent', async () => {
  let called = 0;
  await assert.rejects(
    () => askNim(messages, { env: {}, fetchImpl: async () => { called += 1; return okResponse(); } }),
    (error) => error instanceof AssistantUnavailableError && /not configured|unavailable/i.test(error.message),
  );
  assert.equal(called, 0, 'no request may be made without a key');
});

test('a network failure is the same clear refusal, not a stack trace', async () => {
  await assert.rejects(
    () => askNim(messages, {
      env: { NVIDIA_API_KEY: 'test-only-key' },
      fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND integrate.api.nvidia.com'); },
    }),
    (error) => error instanceof AssistantUnavailableError && !/ENOTFOUND/.test(error.message),
  );
});

test('an error from the service is a refusal, and its body is not handed to the student', async () => {
  await assert.rejects(
    () => askNim(messages, {
      env: { NVIDIA_API_KEY: 'test-only-key' },
      fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'Bearer token invalid: sk-leak' }),
    }),
    (error) => error instanceof AssistantUnavailableError && !/sk-leak/.test(error.message),
  );
});

test('the request carries the key in a header, the token cap, and nothing else of ours', async () => {
  let seen = null;
  const answer = await askNim(messages, {
    env: { NVIDIA_API_KEY: 'test-only-key' },
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return okResponse();
    },
  });

  assert.equal(answer, 'Because nothing changes the counter.');
  assert.match(seen.url, /^https:\/\/integrate\.api\.nvidia\.com\//);
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers.Authorization, 'Bearer test-only-key');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, NIM_MODEL);
  assert.equal(body.max_tokens, ASSISTANT_MAX_OUTPUT_TOKENS);
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages, messages);
  // The key must never travel anywhere but the header.
  assert.doesNotMatch(seen.url, /test-only-key/);
  assert.doesNotMatch(seen.init.body, /test-only-key/);
});

test('a local endpoint override is honoured in a test run and ignored over plain HTTP in production', async () => {
  const seen = [];
  const run = async (env) => askNim(messages, {
    env,
    fetchImpl: async (url) => { seen.push(url); return okResponse(); },
  });

  await run({ NVIDIA_API_KEY: 'k', NVIDIA_NIM_URL: 'http://127.0.0.1:9/v1/chat/completions', NODE_ENV: 'test' });
  assert.equal(seen[0], 'http://127.0.0.1:9/v1/chat/completions');

  await run({ NVIDIA_API_KEY: 'k', NVIDIA_NIM_URL: 'http://cleartext.example/v1', NODE_ENV: 'production' });
  assert.match(seen[1], /^https:\/\/integrate\.api\.nvidia\.com\//, 'a cleartext override is ignored in production');

  await run({ NVIDIA_API_KEY: 'k', NVIDIA_NIM_URL: 'https://proxy.example/v1', NODE_ENV: 'production' });
  assert.equal(seen[2], 'https://proxy.example/v1');
});

test('an empty answer is a refusal, so a blank reply is never logged as help', async () => {
  for (const content of ['', '   ', null]) {
    await assert.rejects(
      () => askNim(messages, { env: { NVIDIA_API_KEY: 'k' }, fetchImpl: async () => okResponse(content) }),
      AssistantUnavailableError,
    );
  }
});

test('a reply longer than the cap is cut, not passed on whole', async () => {
  const answer = await askNim(messages, {
    env: { NVIDIA_API_KEY: 'k' },
    fetchImpl: async () => okResponse('y'.repeat(100_000)),
  });
  assert.ok(answer.length <= 8000, `reply was ${answer.length} characters`);
});

test('the request is given a timeout, so a hanging service does not hold the route', async () => {
  let signal = null;
  await askNim(messages, {
    env: { NVIDIA_API_KEY: 'k' },
    fetchImpl: async (_url, init) => { signal = init.signal; return okResponse(); },
  });
  assert.ok(signal, 'an abort signal must be passed to fetch');
});
