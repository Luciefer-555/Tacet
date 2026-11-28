import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let mongod;
let uri;

async function cleanUsers() {
  const conn = await mongoose.createConnection(uri).asPromise();
  await conn.collection('users').deleteMany({});
  await conn.close();
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  uri = mongod.getUri();
  process.env.MONGODB_URI = uri;
});

test.beforeEach(async () => {
  await cleanUsers();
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
});

test('B1: findSystemOwner aborts if system owner already has passwordHash', async () => {
  const { findSystemOwner } = await import('./seed-open-problems/index.mjs');

  const conn = await mongoose.createConnection(uri).asPromise();
  await conn.collection('users').insertOne({
    username: 'Existing System',
    profileId: 'tacet@system',
    collegeId: '',
    collegeName: '',
    email: 'system@tacet.internal',
    phone: '',
    skills: [],
    role: 'admin',
    joinedAt: new Date(),
    passwordHash: 'some-hash',
    emailVerified: false,
    emailVerificationTokenIssuedAt: null,
    loggedOutAt: null,
  });

  let threw = false;
  try {
    await findSystemOwner(conn);
  } catch (err) {
    threw = true;
    assert.ok(err.message.includes('passwordHash'), 'Should abort due to passwordHash');
  }
  assert.ok(threw, 'findSystemOwner should throw when system owner has passwordHash');

  // Verify nothing was written (no duplicate)
  const count = await conn.collection('users').countDocuments({ profileId: 'tacet@system' });
  assert.equal(count, 1, 'No duplicate system owner should be created');

  await conn.close();
});

test('B1: findSystemOwner aborts if system owner has wrong role', async () => {
  const { findSystemOwner } = await import('./seed-open-problems/index.mjs');

  const conn = await mongoose.createConnection(uri).asPromise();
  await conn.collection('users').insertOne({
    username: 'Wrong Role System',
    profileId: 'tacet@system',
    collegeId: '',
    collegeName: '',
    email: 'system@tacet.internal',
    phone: '',
    skills: [],
    role: 'student',
    joinedAt: new Date(),
    passwordHash: null,
    emailVerified: false,
    emailVerificationTokenIssuedAt: null,
    loggedOutAt: null,
  });

  let threw = false;
  try {
    await findSystemOwner(conn);
  } catch (err) {
    threw = true;
    assert.ok(err.message.includes('role'), 'Should abort due to wrong role');
  }
  assert.ok(threw, 'findSystemOwner should throw when system owner has wrong role');

  await conn.close();
});

test('B1: findSystemOwner aborts if system owner has wrong email', async () => {
  const { findSystemOwner } = await import('./seed-open-problems/index.mjs');

  const conn = await mongoose.createConnection(uri).asPromise();
  await conn.collection('users').insertOne({
    username: 'Wrong Email System',
    profileId: 'tacet@system',
    collegeId: '',
    collegeName: '',
    email: 'wrong@email.com',
    phone: '',
    skills: [],
    role: 'admin',
    joinedAt: new Date(),
    passwordHash: null,
    emailVerified: false,
    emailVerificationTokenIssuedAt: null,
    loggedOutAt: null,
  });

  let threw = false;
  try {
    await findSystemOwner(conn);
  } catch (err) {
    threw = true;
    assert.ok(err.message.includes('email'), 'Should abort due to wrong email');
  }
  assert.ok(threw, 'findSystemOwner should throw when system owner has wrong email');

  await conn.close();
});

test('B1: findSystemOwner succeeds when system owner does not exist', async () => {
  const { findSystemOwner } = await import('./seed-open-problems/index.mjs');

  const conn = await mongoose.createConnection(uri).asPromise();
  const owner = await findSystemOwner(conn);
  assert.ok(owner, 'System owner should be created');
  assert.equal(owner.profileId, 'tacet@system');
  assert.equal(owner.passwordHash, null);
  assert.equal(owner.role, 'admin');

  const count = await conn.collection('users').countDocuments({ profileId: 'tacet@system' });
  assert.equal(count, 1, 'Exactly one system owner should exist');
  await conn.close();
});
