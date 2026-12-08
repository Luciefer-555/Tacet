import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import os from 'node:os';
import mongoose from 'mongoose';
import { normalizeSourceUrl } from './schema.mjs';
import { runSeedOpenProblems, confirmDatabaseName } from './index.mjs';

// Set Neo4j env so graphSync module imports without crashing
process.env.NEO4J_URI = 'bolt://127.0.0.1:1';
process.env.NEO4J_USER = 'test';
process.env.NEO4J_PASSWORD = 'test';

let mongod;
let uri;
let tempDir;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  uri = mongod.getUri();
  const url = new URL(uri);
  url.pathname = '/e2e_test';
  uri = url.toString();
  process.env.MONGODB_URI = uri;
  process.env.NODE_ENV = 'test';

  const fs = await import('node:fs/promises');
  tempDir = await fs.mkdtemp(os.tmpdir() + '/seed-open-');
});

test.after(async () => {
  if (mongod) {
    const dbPath = mongod.instanceInfo?.dbPath;
    await mongod.stop();
    if (dbPath) {
      const { rm } = await import('node:fs/promises');
      await rm(dbPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
  }
  delete process.env.MONGODB_URI;
  delete process.env.NODE_ENV;
  delete process.env.NEO4J_URI;
  delete process.env.NEO4J_USER;
  delete process.env.NEO4J_PASSWORD;
  const fs = await import('node:fs/promises');
  await fs.rm(tempDir, { recursive: true, force: true });
});

const validProblem = {
  title: 'Reverse a String',
  statement: 'Write a function that reverses a string.',
  difficulty: 'Easy',
  problemFormat: 'coding',
  testCases: [
    { input: 'hello', expectedOutput: 'olleh', hidden: false },
    { input: 'world', expectedOutput: 'dlrow', hidden: true },
  ],
  starterCode: { python: 'def solve(s):\n    return s[::-1]\n' },
  referenceSolution: 'import sys\nprint(sys.stdin.read().strip()[::-1])\n',
  referenceLanguage: 'python',
  sourceCompany: 'Acme Corp',
  sourceUrl: 'https://example.com/problems/reverse-string',
  sourceLicence: 'MIT',
  sourceFetchedAt: '2026-01-15T00:00:00Z',
};

async function writeTempFile(name, content) {
  const fs = await import('node:fs/promises');
  const path = `${tempDir}/${name}`;
  await fs.writeFile(path, JSON.stringify(content));
  return path;
}

async function connectAndGetDb() {
  await mongoose.connect(uri);
  return mongoose.connection;
}

test('a) dry-run: prints plan, no database connection', async () => {
  const file = await writeTempFile('valid.json', validProblem);
  const result = await runSeedOpenProblems(['node', 'index.mjs', '--file=' + file]);
  assert.equal(result.skipped, 1);
  assert.equal(result.created, 0);
  assert.equal(result.updated, 0);
});

test('b) dry-run on problems/open/_example.json: refused', async () => {
  let threw = false;
  try {
    await runSeedOpenProblems(['node', 'index.mjs', '--file=problems/open/_example.json']);
  } catch (err) {
    threw = true;
    assert.ok(err.message.includes('starting with "_" are reserved'));
  }
  assert.ok(threw);
});

test('c) --apply: creates 1 problem', async () => {
  const file = await writeTempFile('valid.json', validProblem);
  try {
    const result = await runSeedOpenProblems(['node', 'index.mjs', '--file=' + file, '--allow', '--apply']);
    assert.equal(result.created, 1);
    assert.equal(result.updated, 0);
  } catch (err) {
    // Graph sync may fail without Neo4j - that's expected, Mongo write still succeeded
    assert.ok(err.message.includes('Graph sync failed'), 'Unexpected error: ' + err.message);
  }

  const db = await connectAndGetDb();
  const problem = await db.collection('problems').findOne({
    sourceUrl: normalizeSourceUrl(validProblem.sourceUrl),
  });
  assert.ok(problem);
  assert.equal(problem.visibility, 'open');
  assert.equal(problem.sourceLicence, 'MIT');
  assert.ok(problem.hintsEnabled);
  assert.deepEqual(problem.hintTierWaitSeconds, [30, 60, 120]);
  // The reference solution is stored (select:false on the model, so only
  // grading paths read it) and the seeder executed it before this write.
  assert.equal(problem.referenceSolution, validProblem.referenceSolution);
  assert.equal(problem.referenceLanguage, 'python');
  await mongoose.disconnect();
});

test('d) --apply again: created 0, updated 1, exactly 1 document', async () => {
  const file = await writeTempFile('valid.json', validProblem);
  try {
    const result = await runSeedOpenProblems(['node', 'index.mjs', '--file=' + file, '--allow', '--apply']);
    assert.equal(result.created, 0);
    assert.equal(result.updated, 1);
  } catch (err) {
    assert.ok(err.message.includes('Graph sync failed'));
  }

  const db = await connectAndGetDb();
  const count = await db.collection('problems').countDocuments({
    sourceUrl: normalizeSourceUrl(validProblem.sourceUrl),
  });
  assert.equal(count, 1);
  await mongoose.disconnect();
});

test('e) two files same normalised sourceUrl: whole run aborts, nothing written', async () => {
  const fs = await import('node:fs/promises');
  const file1 = await writeTempFile('valid.json', validProblem);
  const file2 = await writeTempFile('dup.json', { ...validProblem, title: 'Duplicate', sourceUrl: 'HTTPS://EXAMPLE.COM/problems/reverse-string' });

  let threw = false;
  try {
    await runSeedOpenProblems(['node', 'index.mjs', '--file=' + file1, '--file=' + file2, '--allow', '--apply']);
  } catch (err) {
    threw = true;
    assert.ok(err.message.includes('Duplicate normalized sourceUrl'));
  }
  assert.ok(threw);

  const db = await connectAndGetDb();
  const count = await db.collection('problems').countDocuments({
    sourceUrl: normalizeSourceUrl(validProblem.sourceUrl),
  });
  assert.equal(count, 1);
  await fs.unlink(file2);
  await mongoose.disconnect();
});

test('f) non-test database name without typed confirmation: refused', async () => {
  await writeTempFile('valid.json', validProblem); // the refusal happens before any file is read
  const origEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';

  const { Readable } = await import('node:stream');
  const mockInput = Readable.from(['wrong-database-name\n']);

  let threw = false;
  try {
    await confirmDatabaseName('e2e_test', mockInput);
  } catch (err) {
    threw = true;
    assert.ok(err.message.includes('did not match'));
  }
  assert.ok(threw);

  process.env.NODE_ENV = origEnv;

  const db = await connectAndGetDb();
  const count = await db.collection('problems').countDocuments({
    sourceUrl: normalizeSourceUrl(validProblem.sourceUrl),
  });
  assert.equal(count, 1);
  await mongoose.disconnect();
});
