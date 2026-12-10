import test from 'node:test';
import assert from 'node:assert/strict';
import { judge0SmokeCases, runJudge0Smoke } from './judge0-smoke.mjs';

test('smoke rejects missing explicit Judge0 URL before executing', async () => {
  let called = false;
  await assert.rejects(runJudge0Smoke({ env: {}, execute: async () => { called = true; } }), /JUDGE0_URL/);
  assert.equal(called, false);
});

test('smoke cannot pass a timeout, compile error, or crash as an egress denial', async () => {
  for (const statusId of [5, 6, 11, 13]) {
    const results = await runJudge0Smoke({ env: { JUDGE0_URL: 'http://fixture/submissions?wait=true' }, execute: async () => ({ statusId, output: 'BLOCKED', stderr: '' }) });
    assert.equal(results.find(r => r.name === 'network-egress').passed, false);
  }
});

test('smoke requires exact success and resource-limit evidence', async () => {
  const results = await runJudge0Smoke({ env: { JUDGE0_URL: 'http://fixture/submissions?wait=true' }, execute: async (_language, source) => {
    const item = judge0SmokeCases.find(c => c.source === source);
    return item.name === 'timeout' ? { statusId: 5, output: '', stderr: '' }
      : { statusId: 3, output: item.expected, stderr: '' };
  } });
  assert.ok(results.every(r => r.passed));
  assert.deepEqual(results.map(r => r.name), ['python', 'rust', 'timeout', 'memory-limit', 'network-egress']);
});

test('network probe attempts a socket and memory probe allocates beyond the app limit', () => {
  assert.match(judge0SmokeCases.find(c => c.name === 'network-egress').source, /create_connection/);
  assert.match(judge0SmokeCases.find(c => c.name === 'memory-limit').source, /MemoryError/);
});
