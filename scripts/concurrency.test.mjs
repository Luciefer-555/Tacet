import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapWithConcurrency } from '../lib/concurrency.ts';
import { judge0MaxConcurrency } from '../lib/codeExecutor.ts';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('keeps input order and never exceeds the concurrency limit', async () => {
  let inFlight = 0;
  let peak = 0;
  const results = await mapWithConcurrency([30, 5, 20, 1, 10, 2], 3, async (ms, index) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await delay(ms);
    inFlight -= 1;
    return index;
  });
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5]);
  assert.equal(peak, 3);
});

test('rejects with the first error and starts no new work after it', async () => {
  const started = [];
  await assert.rejects(
    mapWithConcurrency([1, 2, 3, 4], 1, async (value) => {
      started.push(value);
      if (value === 2) throw new Error('boom');
      return value;
    }),
    /boom/,
  );
  assert.deepEqual(started, [1, 2]);
});

test('Judge0 concurrency defaults to 4 and accepts only small positive integers', () => {
  assert.equal(judge0MaxConcurrency({}), 4);
  assert.equal(judge0MaxConcurrency({ JUDGE0_MAX_CONCURRENCY: '8' }), 8);
  assert.equal(judge0MaxConcurrency({ JUDGE0_MAX_CONCURRENCY: '0' }), 4);
  assert.equal(judge0MaxConcurrency({ JUDGE0_MAX_CONCURRENCY: '500' }), 4);
  assert.equal(judge0MaxConcurrency({ JUDGE0_MAX_CONCURRENCY: 'abc' }), 4);
});

test('Judge0 requests carry the auth token; production refuses to run without one', async () => {
  const { judge0RequestHeaders } = await import('../lib/codeExecutor.ts');
  assert.deepEqual(judge0RequestHeaders({ JUDGE0_AUTH_TOKEN: 'tok' }), { 'Content-Type': 'application/json', 'X-Auth-Token': 'tok' });
  assert.deepEqual(judge0RequestHeaders({ JUDGE0_AUTH_TOKEN: 'tok', JUDGE0_AUTH_HEADER: 'X-Judge0-Token' }), { 'Content-Type': 'application/json', 'X-Judge0-Token': 'tok' });
  assert.equal(judge0RequestHeaders({ NODE_ENV: 'production' }), null, 'production needs JUDGE0_AUTH_TOKEN');
  assert.equal(judge0RequestHeaders({ NODE_ENV: 'production', JUDGE0_AUTH_TOKEN: 'tok', JUDGE0_AUTH_HEADER: 'bad header\r\n' }), null, 'invalid header names are refused');
  assert.deepEqual(judge0RequestHeaders({ NODE_ENV: 'development' }), { 'Content-Type': 'application/json' });
});
