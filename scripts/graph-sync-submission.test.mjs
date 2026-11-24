// Set Neo4j env vars before importing graphSync (which imports neo4j.ts at module scope)
process.env.NEO4J_URI = 'bolt://127.0.0.1:1';
process.env.NEO4J_USER = 'test';
process.env.NEO4J_PASSWORD = 'test';

import test from 'node:test';
import assert from 'node:assert/strict';

// Import graphSync - this triggers neo4j.ts module scope which reads env vars
const graphSync = await import('../lib/graphSync.ts');

test('syncSubmission does not crash when problem node missing from Neo4j', async () => {
  const sessionWithTracking = {
    run: async (query) => {
      // Simulate Neo4j throwing when Problem node doesn't exist
      if (query.includes('MATCH (p:Problem')) {
        throw new Error('Node not found: Problem');
      }
      return {};
    },
    close: async () => {},
  };
  const driverWithTracking = {
    session: () => sessionWithTracking,
  };
  // Override the cached driver before calling syncSubmission
  globalThis._neo4jDriver = driverWithTracking;

  await assert.rejects(
    graphSync.syncSubmission({
      id: 'sub-1',
      studentId: 'stu-1',
      problemId: 'prob-1',
      aiScore: null,
      rank: null,
      submittedAt: new Date(),
    }),
    /Node not found: Problem/
  );
});

test('syncSubmission succeeds when Problem node exists in Neo4j', async () => {
  const session = {
    run: async () => ({}),
    close: async () => {},
  };
  const driver = {
    session: () => session,
  };
  globalThis._neo4jDriver = driver;

  await assert.doesNotReject(
    graphSync.syncSubmission({
      id: 'sub-2',
      studentId: 'stu-2',
      problemId: 'prob-2',
      aiScore: null,
      rank: null,
      submittedAt: new Date(),
    })
  );
});
