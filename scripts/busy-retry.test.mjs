import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchWithBusyRetry, BUSY_RETRY_LIMITS } from '../lib/busyRetry.ts';
import { retryGuidance } from '../lib/retryGuidance.ts';

const busy = (retryAfter = '5') => new Response(JSON.stringify({ success: false, code: 'EXECUTION_BUSY', error: 'busy' }), { status: 503, headers: { 'retry-after': retryAfter } });
const ok = () => new Response(JSON.stringify({ success: true }), { status: 200 });

test('a busy runner is retried with the server wait, and the editor is told each time', async () => {
  const replies = [busy('2'), busy('3'), ok()];
  const waits = [];
  const notices = [];
  const response = await fetchWithBusyRetry(async () => replies.shift(), {
    sleep: async (ms) => { waits.push(ms); },
    onRetry: (attempt, waitMs) => notices.push([attempt, waitMs]),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(waits, [2000, 3000]);
  assert.deepEqual(notices, [[1, 2000], [2, 3000]]);
});

test('a burst at a deadline keeps retrying for a bounded time, then hands back the busy answer', async () => {
  let calls = 0;
  let waited = 0;
  const response = await fetchWithBusyRetry(async () => { calls += 1; return busy('5'); }, { now: () => waited, sleep: async (ms) => { waited += ms; } });
  assert.equal(response.status, 503, 'the caller still sees the busy response and shows its guidance');
  assert.equal((await response.json()).code, 'EXECUTION_BUSY', 'the body is still readable');
  assert.ok(calls > 3, 'it retried more than a couple of times');
  assert.ok(waited <= BUSY_RETRY_LIMITS.maxTotalWaitMs, 'within the total wait budget');
});

test('a missing or absurd Retry-After is clamped', async () => {
  const waits = [];
  const replies = [busy(''), busy('9999'), ok()];
  await fetchWithBusyRetry(async () => replies.shift(), { sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [BUSY_RETRY_LIMITS.defaultWaitMs, BUSY_RETRY_LIMITS.maxWaitMs]);
});

test('only EXECUTION_BUSY is retried: an outage, a closed challenge or a success is returned at once', async () => {
  for (const reply of [
    new Response(JSON.stringify({ code: 'RUNNER_UNAVAILABLE' }), { status: 503 }),
    new Response(JSON.stringify({ error: 'closed' }), { status: 403 }),
    new Response('not json', { status: 503 }),
    ok(),
  ]) {
    let calls = 0;
    const response = await fetchWithBusyRetry(async () => { calls += 1; return reply; }, { sleep: async () => {} });
    assert.equal(calls, 1);
    assert.equal(response.status, reply.status);
  }
});

test('a runner outage gets its own sentence, not the generic busy one', () => {
  const guidance = retryGuidance({ status: 503, code: 'RUNNER_UNAVAILABLE' });
  assert.ok(guidance);
  assert.match(guidance.message, /not run|no attempt/i);
  assert.notEqual(guidance.message, retryGuidance({ status: 503 }).message);
});

test('the retry budget is wall time, so a server that holds each request for a slot cannot stretch it', async () => {
  let clock = 0;
  let calls = 0;
  const response = await fetchWithBusyRetry(async () => {
    calls += 1;
    clock += 30_000; // the server waited RUNNER_SLOT_WAIT_MS for a slot, then answered busy
    return busy('5');
  }, { now: () => clock, sleep: async (ms) => { clock += ms; } });
  assert.equal(response.status, 503);
  assert.equal(calls, 2, 'a second request already ends past the 60 s budget, so no third one is sent');
  assert.ok(clock <= BUSY_RETRY_LIMITS.maxTotalWaitMs + 30_000, 'no wait starts after the budget is spent');
});
