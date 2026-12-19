import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { maskEmail, parseAdminEmails, planAdminPromotion } from '../lib/adminBootstrap.ts';

/**
 * The first production admin. There is no public route and no default
 * password: a person signs up normally, verifies their email, and an operator
 * with database access lists that email in ADMIN_EMAILS and runs
 * scripts/create-admin.mjs --apply.
 */

test('ADMIN_EMAILS is trimmed, lower-cased and de-duplicated', () => {
  assert.deepEqual(parseAdminEmails(' Ops@SVCE.edu , ops@svce.edu,hod@svce.edu '), ['ops@svce.edu', 'hod@svce.edu']);
});

test('a missing, empty or malformed ADMIN_EMAILS is refused rather than promoting nobody silently', () => {
  assert.throws(() => parseAdminEmails(undefined), /ADMIN_EMAILS/);
  assert.throws(() => parseAdminEmails('  ,  '), /ADMIN_EMAILS/);
  assert.throws(() => parseAdminEmails('ops@svce.edu, not-an-email'), /ADMIN_EMAILS/);
});

const allowed = new Set(['ops@svce.edu']);
const base = { email: 'ops@svce.edu', role: 'student', emailVerified: true, passwordHash: 'hash', profileId: 'tacet@ABC123' };

test('a verified, password-holding student or mentor on the list is promoted', () => {
  assert.deepEqual(planAdminPromotion(base, allowed), { action: 'promote' });
  assert.deepEqual(planAdminPromotion({ ...base, role: 'mentor' }, allowed), { action: 'promote' });
});

test('everybody else is skipped, with the reason', () => {
  assert.deepEqual(planAdminPromotion({ ...base, email: 'other@svce.edu' }, allowed), { action: 'skip', reason: 'not_listed' });
  assert.deepEqual(planAdminPromotion({ ...base, role: 'admin' }, allowed), { action: 'skip', reason: 'already_admin' });
  assert.deepEqual(planAdminPromotion({ ...base, emailVerified: false }, allowed), { action: 'skip', reason: 'email_unverified' });
  assert.deepEqual(planAdminPromotion({ ...base, role: 'hiring_manager' }, allowed), { action: 'skip', reason: 'company_account' });
  assert.deepEqual(planAdminPromotion({ ...base, passwordHash: null }, allowed), { action: 'skip', reason: 'no_password' });
  assert.deepEqual(planAdminPromotion({ ...base, profileId: 'tacet@system' }, allowed), { action: 'skip', reason: 'system_account' });
});

test('emails are masked in script output', () => {
  assert.equal(maskEmail('ops@svce.edu'), 'o***@svce.edu');
  assert.ok(!maskEmail('ops@svce.edu').includes('ops'));
});

// The script itself, against a real mongod.

let mongod;
let uri;
let runCreateAdmin;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/create_admin_test';
  uri = url.toString();
  await mongoose.connect(uri);
  ({ runCreateAdmin } = await import('./create-admin.mjs'));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

async function seed() {
  await mongoose.connection.db.dropDatabase();
  const users = mongoose.connection.db.collection('users');
  await users.insertMany([
    { username: 'Ops', email: 'ops@svce.edu', role: 'student', emailVerified: true, passwordHash: 'h', profileId: 'tacet@OPS001', collegeId: 'SVCE' },
    { username: 'Unverified', email: 'new@svce.edu', role: 'student', emailVerified: false, passwordHash: 'h', profileId: 'tacet@NEW001', collegeId: 'SVCE' },
    { username: 'Bystander', email: 'student@svce.edu', role: 'student', emailVerified: true, passwordHash: 'h', profileId: 'tacet@STU001', collegeId: 'SVCE' },
  ]);
  return users;
}

function quietLog() {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)) };
}

test('without --apply nothing is written', async () => {
  const users = await seed();
  const out = quietLog();
  const result = await runCreateAdmin({ argv: [], env: { MONGODB_URI: uri, ADMIN_EMAILS: 'ops@svce.edu' }, log: out.log });
  assert.equal(result.applied, false);
  assert.equal(result.promoted, 0);
  assert.equal((await users.findOne({ email: 'ops@svce.edu' })).role, 'student');
  assert.ok(out.lines.some((line) => /dry run/i.test(line)));
});

test('--apply promotes only listed, verified accounts and records the promotion', async () => {
  const users = await seed();
  const out = quietLog();
  const result = await runCreateAdmin({
    argv: ['--apply'],
    env: { MONGODB_URI: uri, ADMIN_EMAILS: 'OPS@svce.edu,new@svce.edu,ghost@svce.edu' },
    log: out.log,
  });
  assert.equal(result.applied, true);
  assert.equal(result.promoted, 1);
  assert.equal((await users.findOne({ email: 'ops@svce.edu' })).role, 'admin');
  assert.equal((await users.findOne({ email: 'new@svce.edu' })).role, 'student', 'an unverified account is never promoted');
  assert.equal((await users.findOne({ email: 'student@svce.edu' })).role, 'student');
  assert.deepEqual(result.notFound, ['g***@svce.edu']);

  const audit = await mongoose.connection.db.collection('approvalaudits').findOne({ decision: 'promote_admin' });
  assert.ok(audit, 'the promotion is in the approval audit trail');
  assert.equal(audit.decidedVia, 'bootstrap');

  // Output never carries a whole email address or a password hash.
  const output = out.lines.join('\n');
  assert.ok(!output.includes('ops@svce.edu'));
  assert.ok(!output.includes('passwordHash'));
});

test('running it again is a no-op', async () => {
  await seed();
  const env = { MONGODB_URI: uri, ADMIN_EMAILS: 'ops@svce.edu' };
  await runCreateAdmin({ argv: ['--apply'], env, log: () => {} });
  const again = await runCreateAdmin({ argv: ['--apply'], env, log: () => {} });
  assert.equal(again.promoted, 0);
  assert.equal(await mongoose.connection.db.collection('approvalaudits').countDocuments({ decision: 'promote_admin' }), 1);
});

test('it refuses to run without MONGODB_URI or ADMIN_EMAILS', async () => {
  await assert.rejects(runCreateAdmin({ argv: [], env: { ADMIN_EMAILS: 'ops@svce.edu' }, log: () => {} }), /MONGODB_URI/);
  await assert.rejects(runCreateAdmin({ argv: [], env: { MONGODB_URI: uri }, log: () => {} }), /ADMIN_EMAILS/);
});
