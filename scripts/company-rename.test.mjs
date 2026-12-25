import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/** A company that renames itself keeps its approved name everywhere until an admin approves the new one. */

let mongod;
let store;
const admin = String(new mongoose.Types.ObjectId());
const userId = String(new mongoose.Types.ObjectId());

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/company_rename_test';
  await mongoose.connect(url.toString());
  store = await import('../lib/companyProfileStore.ts');
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const collection = (name) => mongoose.connection.db.collection(name);
const save = (companyId, name, description = 'We build robots.') => store.saveCompanyProfile(companyId, userId, { name, website: null, description });
const shownName = async (companyId) => (await store.companyBrands([companyId])).get(companyId).companyName;
const decide = (companyId, name, decision) => store.decideCompanyName({ companyId, name, decision, adminId: admin });
const audits = async (companyId) => {
  const company = await collection('companies').findOne({ companyId });
  return collection('approvalaudits').find({ subjectId: company._id }).toArray();
};
/** As signup leaves it: the name the admin approved the company under. */
const signUp = (companyId, name) => collection('companies').insertOne({ companyId, name, createdBy: new mongoose.Types.ObjectId(), createdAt: new Date() });

test('a new name waits, and students keep seeing the old one until it is approved', async () => {
  await signUp('COMP_A', 'Acme');
  const saved = await save('COMP_A', 'Google', 'We search.');
  assert.deepEqual([saved.name, saved.pendingName, saved.description], ['Acme', 'Google', 'We search.'], 'the rest of the profile is saved at once');
  assert.equal(await shownName('COMP_A'), 'Acme');
  assert.deepEqual(await store.pendingCompanyNames(), [{ companyId: 'COMP_A', name: 'Acme', pendingName: 'Google' }]);

  assert.equal(await decide('COMP_A', 'Google', 'approve'), true);
  assert.equal(await shownName('COMP_A'), 'Google');
  assert.equal((await store.loadCompanyProfile('COMP_A')).pendingName, null);
  assert.deepEqual(await store.pendingCompanyNames(), []);
  const [audit, ...more] = await audits('COMP_A');
  assert.equal(more.length, 0);
  assert.deepEqual([audit.subjectKind, audit.decision, audit.fromStatus, audit.toStatus, String(audit.decidedBy)], ['company_name', 'approve', 'Acme', 'Google', admin]);
});

test('a refused name is dropped, and the old one stays', async () => {
  await signUp('COMP_B', 'Beta');
  await save('COMP_B', 'Microsoft');
  assert.equal(await decide('COMP_B', 'Microsoft', 'reject'), true);
  const profile = await store.loadCompanyProfile('COMP_B');
  assert.deepEqual([profile.name, profile.pendingName], ['Beta', null]);
  const [audit] = await audits('COMP_B');
  assert.deepEqual([audit.decision, audit.fromStatus, audit.toStatus], ['reject', 'Beta', 'Beta']);
  assert.match(audit.reason, /Microsoft/);
});

test('an admin approves only the name they were shown, and only once', async () => {
  await signUp('COMP_C', 'Gamma');
  await save('COMP_C', 'Gamma Labs');
  await save('COMP_C', 'Apple');
  assert.equal(await decide('COMP_C', 'Gamma Labs', 'approve'), false, 'the company changed the name after the admin loaded the page');
  assert.equal(await shownName('COMP_C'), 'Gamma');
  assert.deepEqual(await Promise.all([decide('COMP_C', 'Apple', 'approve'), decide('COMP_C', 'Apple', 'approve')]).then((all) => all.sort()), [false, true]);
  assert.equal((await audits('COMP_C')).length, 1);
  assert.equal(await decide('COMP_NONE', 'Apple', 'approve'), false);
});

test('saving the current name again asks for nothing, and withdraws a name that was waiting', async () => {
  await signUp('COMP_D', 'Delta');
  assert.equal((await save('COMP_D', 'Delta')).pendingName, null);
  await save('COMP_D', 'Delta Two');
  assert.equal((await save('COMP_D', 'Delta')).pendingName, null);
  assert.deepEqual(await store.pendingCompanyNames(), []);
  assert.equal(await decide('COMP_D', 'Delta Two', 'approve'), false);
});
