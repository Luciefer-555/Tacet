import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';

let mongod;
let uri;
let tempDir;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  uri = mongod.getUri();
  const url = new URL(uri);
  url.pathname = '/e2e_source_company_test';
  uri = url.toString();
  process.env.MONGODB_URI = uri;
  process.env.NODE_ENV = 'test';
  process.env.NEO4J_URI = 'bolt://127.0.0.1:1';
  process.env.NEO4J_USER = 'test';
  process.env.NEO4J_PASSWORD = 'test';

  const seedConn = await mongoose.createConnection(uri).asPromise();
  await seedConn.collection('users').insertOne({
    username: 'Tacet System', profileId: 'tacet@system', collegeId: '', collegeName: '',
    email: 'system@tacet.internal', phone: '', skills: [], role: 'admin',
    joinedAt: new Date(), passwordHash: null, emailVerified: false,
    emailVerificationTokenIssuedAt: null, loggedOutAt: null,
  });
  await seedConn.close();

  tempDir = await fs.mkdtemp(os.tmpdir() + '/src-company-');
  await fs.writeFile(`${tempDir}/acme.json`, JSON.stringify({
    title: 'Acme Problem',
    statement: 'Reverse a string.',
    difficulty: 'Easy',
    problemFormat: 'coding',
    testCases: [
      { input: 'hello', expectedOutput: 'olleh', hidden: false },
      { input: 'world', expectedOutput: 'dlrow', hidden: true },
    ],
    starterCode: { python: 'def solve(s):\n    return s[::-1]\n' },
    // The seeder executes this before it writes anything; see D-35.
    referenceSolution: 'import sys\nprint(sys.stdin.read().strip()[::-1])\n',
    referenceLanguage: 'python',
    sourceCompany: 'Acme',
    sourceUrl: 'https://example.com/problems/acme',
    sourceLicence: 'MIT',
    sourceFetchedAt: '2026-01-15T00:00:00Z',
  }));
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
  const fs2 = await import('node:fs/promises');
  await fs2.rm(tempDir, { recursive: true, force: true });
});

test('seed a problem with source company "Acme"', async () => {
  const seedEnv = {
    ...process.env,
    MONGODB_URI: uri,
    NODE_ENV: 'test',
    NEO4J_URI: 'bolt://127.0.0.1:1',
    NEO4J_USER: 'test',
    NEO4J_PASSWORD: 'test',
  };

  try {
    execFileSync('node', [
      '--import', './scripts/register-loader.mjs',
      '--experimental-strip-types',
      'scripts/seed-open-problems/index.mjs',
      '--file=' + `${tempDir}/acme.json`,
      '--allow',
      '--apply',
    ], { env: seedEnv, encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 });
  } catch (err) {
    const message = err.message ?? '';
    const stderr = err.stderr ?? '';
    if (!stderr.includes('Graph sync failed') && !message.includes('Graph sync failed')) {
      throw err;
    }
  }

  await mongoose.connect(uri);
  const problem = await mongoose.connection.collection('problems').findOne({
    sourceUrl: 'https://example.com/problems/acme',
  });
  assert.ok(problem, 'problem should be seeded');
  assert.equal(problem.sourceCompany, 'Acme', 'sourceCompany should be stored');
  await mongoose.disconnect();
});

test('Problem model accepts sourceCompany field', async () => {
  await mongoose.connect(uri);
  const Problem = (await import('../models/problem.ts')).default;
  const doc = new Problem({
    title: 'Test',
    statement: 'test',
    difficulty: 'Easy',
    status: 'open',
    visibility: 'open',
    sourceCompany: 'TestCo',
    problemType: 'company',
    problemFormat: 'coding',
    postedBy: new mongoose.Types.ObjectId(),
    postedByRole: 'admin',
    requiredSkills: [],
    testCases: [],
  });
  assert.equal(doc.sourceCompany, 'TestCo');
  await mongoose.disconnect();
});
