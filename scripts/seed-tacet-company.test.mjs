import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/** The command that sets up the company named TACET, against a real mongod. */

let mongod;
let uri;
let db;
let runSeedTacetCompany;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/seed_tacet_company_test';
  uri = url.toString();
  await mongoose.connect(uri);
  db = mongoose.connection.db;
  ({ runSeedTacetCompany } = await import('./seed-tacet-company.mjs'));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const EMAIL = 'desk@tacet.test';

async function seed(change = {}) {
  await db.dropDatabase();
  const user = {
    _id: new mongoose.Types.ObjectId(), email: EMAIL, role: 'hiring_manager', companyId: 'COMP_1',
    emailVerified: true, passwordHash: 'hash', companyApprovalStatus: 'pending', ...change,
  };
  await db.collection('users').insertOne(user);
  await db.collection('companies').insertOne({ companyId: 'COMP_1', name: 'Partner Company', createdBy: user._id });
}

const lines = [];
const run = (argv = ['--apply'], env = {}) => {
  lines.length = 0;
  return runSeedTacetCompany({ argv, env: { MONGODB_URI: uri, TACET_COMPANY_EMAIL: EMAIL, ...env }, log: (line) => lines.push(line) });
};
const state = async () => ({
  name: (await db.collection('companies').findOne({ companyId: 'COMP_1' })).name,
  status: (await db.collection('users').findOne({ email: EMAIL })).companyApprovalStatus,
  audits: await db.collection('approvalaudits').countDocuments(),
});

test('without --apply nothing is written', async () => {
  await seed();
  assert.deepEqual(await run([]), { applied: false, renamed: false, approved: false });
  assert.deepEqual(await state(), { name: 'Partner Company', status: 'pending', audits: 0 });
});

test('--apply names the company TACET, approves it and records the approval once', async () => {
  await seed();
  assert.deepEqual(await run(), { applied: true, renamed: true, approved: true });
  assert.deepEqual(await state(), { name: 'TACET', status: 'approved', audits: 1 });
  assert.deepEqual(await run(), { applied: true, renamed: false, approved: false }, 'a second run changes nothing');
  assert.equal((await state()).audits, 1);
  assert.doesNotMatch(lines.join('\n'), /desk@/, 'the email is masked');
});

test('--apply fills in what TACET does, once, and leaves the logo to the platform default', async () => {
  const company = () => db.collection('companies').findOne({ companyId: 'COMP_1' });
  await seed();
  await run([]);
  assert.equal((await company()).description, undefined, 'a dry run writes nothing');
  await run();
  const { description, logoUrl } = await company();
  assert.ok(description.length > 0 && description.length <= 500);
  assert.equal(logoUrl ?? null, null, 'no logo means the TACET logo');

  await db.collection('companies').updateOne({ companyId: 'COMP_1' }, { $set: { description: 'Our own words.' } });
  await run();
  assert.equal((await company()).description, 'Our own words.', 'what the company wrote is kept');
});

test('a company account with no recorded status counts as pending', async () => {
  await seed();
  await db.collection('users').updateOne({ email: EMAIL }, { $unset: { companyApprovalStatus: 1 } });
  assert.equal((await run()).approved, true);
});

test('an account that is not a verified company account is refused and left alone', async () => {
  for (const [change, reason] of [
    [{ role: 'student' }, /not a company account/],
    [{ emailVerified: false }, /not verified/],
    [{ passwordHash: null }, /no password/],
    [{ companyApprovalStatus: 'rejected' }, /rejected/],
  ]) {
    await seed(change);
    const before = await state();
    await assert.rejects(run(), reason);
    assert.deepEqual(await state(), before);
  }
  await seed();
  await assert.rejects(run(['--apply'], { TACET_COMPANY_EMAIL: 'nobody@tacet.test' }), /no account/);
});

test('a second company named TACET is refused', async () => {
  await seed();
  await db.collection('companies').insertOne({ companyId: 'COMP_2', name: 'Tacet' });
  await assert.rejects(run(), /already named TACET/);
  assert.equal((await state()).status, 'pending');
});

test('the environment is required, by name', async () => {
  await assert.rejects(run([], { MONGODB_URI: '' }), /MONGODB_URI/);
  await assert.rejects(run([], { TACET_COMPANY_EMAIL: '' }), /TACET_COMPANY_EMAIL/);
});
