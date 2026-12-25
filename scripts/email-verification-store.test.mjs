import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/** Emailed verification links, against a real mongod: random, hashed at rest, expiring, single use. */

let mongod;
let store;

test.before(async () => {
  process.env.APP_BASE_URL = 'https://tacet.test';
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/email_verification_store_test';
  await mongoose.connect(url.toString());
  store = await import('../lib/emailVerificationStore.ts');
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const users = () => mongoose.connection.db.collection('users');

async function insertUser(fields = {}) {
  const _id = new mongoose.Types.ObjectId();
  const user = {
    _id, username: 'Someone', email: `${_id}@acme.test`, profileId: `tacet@${_id}`, phone: String(_id),
    role: 'hiring_manager', companyId: `COMP_${_id}`, emailVerified: false, joinedAt: new Date(), ...fields,
  };
  await users().insertOne(user);
  return user;
}

async function mailedToken(user, now) {
  let link;
  await store.sendVerification(user, { now, send: async (_to, url) => { link = url; } });
  return new URL(link).searchParams.get('token');
}

test('a link carries a random token, and only its hash is stored', async () => {
  const user = await insertUser();
  const first = await mailedToken(user);
  const stored = await users().findOne({ _id: user._id });
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(stored).includes(first), false, 'the token itself is at rest');
  assert.match(stored.emailVerificationTokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(await mailedToken(user), first);
});

test('the token hash is not part of an ordinary read of the user', async () => {
  const user = await insertUser();
  await mailedToken(user);
  const { default: User } = await import('../models/user.ts');
  const read = await User.findById(user._id).lean();
  assert.equal('emailVerificationTokenHash' in read, false);
});

test('a token verifies once, even when it is used twice at the same moment', async () => {
  const user = await insertUser();
  const token = await mailedToken(user);
  const results = await Promise.all([store.consumeVerificationToken(token), store.consumeVerificationToken(token)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await store.consumeVerificationToken(token), null);
  const stored = await users().findOne({ _id: user._id });
  assert.equal(stored.emailVerified, true);
  assert.equal(stored.emailVerificationTokenHash, undefined);
});

test('a token stops working after a day', async () => {
  const user = await insertUser();
  const sentAt = new Date('2027-01-01T00:00:00Z');
  const token = await mailedToken(user, sentAt);
  const day = 24 * 60 * 60 * 1000;
  assert.equal(await store.consumeVerificationToken(token, new Date(sentAt.getTime() + day)), null);
  assert.equal((await users().findOne({ _id: user._id })).emailVerified, false);
  assert.ok(await store.consumeVerificationToken(token, new Date(sentAt.getTime() + day - 1000)));
});

test('a newer link replaces the older one', async () => {
  const user = await insertUser();
  const older = await mailedToken(user);
  const newer = await mailedToken(user);
  assert.equal(await store.consumeVerificationToken(older), null);
  assert.ok(await store.consumeVerificationToken(newer));
});

test('a made-up, empty or non-hex token verifies nobody', async () => {
  await insertUser();
  for (const token of ['', 'x', 'a'.repeat(64), 'eyJhbGciOiJIUzI1NiJ9.e30.x']) {
    assert.equal(await store.consumeVerificationToken(token), null);
  }
});

test('a failed delivery stores nothing, so the earlier link still works and no wait starts', async () => {
  const user = await insertUser();
  const token = await mailedToken(user, new Date(Date.now() - 60 * 60 * 1000));
  await assert.rejects(store.sendVerification(user, { send: async () => { throw new Error('down'); } }));
  assert.ok(await store.consumeVerificationToken(token));
});

test('the wait between two links is two minutes', () => {
  const now = Date.now();
  assert.equal(store.verificationWaitMs({}, now), 0);
  assert.equal(store.verificationWaitMs({ emailVerificationTokenIssuedAt: new Date(now - 60_000) }, now), 60_000);
  assert.equal(store.verificationWaitMs({ emailVerificationTokenIssuedAt: new Date(now - 120_000) }, now), 0);
});
