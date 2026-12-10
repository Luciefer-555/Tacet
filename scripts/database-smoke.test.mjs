import test from 'node:test';
import assert from 'node:assert/strict';
import { runDatabaseSmoke } from './mongo-sandbox-smoke.mjs';

test('database smoke requires explicit sandbox configuration before writes', async () => {
  let called = false;
  await assert.rejects(runDatabaseSmoke({ env: {}, mongo: async () => { called = true; } }), /SANDBOX_MONGODB_URI/);
  assert.equal(called, false);
});

test('database smoke executes SQL and checks Mongo query rejection', async () => {
  const results = await runDatabaseSmoke({ env: { SANDBOX_MONGODB_URI: 'fixture' }, mongo: async ({ studentQuery }) =>
    studentQuery.includes('$where') ? { passed: false, error: 'Security validation failed: rejected' }
      : { passed: true, actualResult: [{ value: 42 }] } });
  assert.ok(results.every(r => r.passed));
  assert.deepEqual(results.map(r => r.name), ['sql', 'sql-isolation', 'mongo', 'mongo-operator-rejected']);
});

test('a Mongo transport failure is not accepted as operator rejection', async () => {
  const results = await runDatabaseSmoke({ env: { SANDBOX_MONGODB_URI: 'fixture' }, mongo: async () => { throw new Error('private connection details'); } });
  assert.equal(results.find(r => r.name === 'mongo-operator-rejected').passed, false);
  assert.ok(!JSON.stringify(results).includes('private'));
});
