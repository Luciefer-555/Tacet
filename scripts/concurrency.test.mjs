import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapWithConcurrency } from '../lib/concurrency.ts';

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
