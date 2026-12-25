import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { canUseDbProblem, toAccessProblem } from '../lib/access.ts';

/** A company's SQL or MongoDB challenge has a private link, by the rules coding challenges follow. */

const oid = () => new mongoose.Types.ObjectId();
const owner = { userId: String(oid()), role: 'hiring_manager' };
const student = { userId: String(oid()), role: 'student', collegeId: 'COLLEGE_A', emailVerified: true };
const CODE = 'ABCDEFGH';

let mongod;
let sharing;
let DbProblem;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/db_share_link_test';
  await mongoose.connect(url.toString());
  sharing = await import('../lib/challengeSharing.ts');
  ({ default: DbProblem } = await import('../models/dbProblem.ts'));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const companyChallenge = (change = {}) => DbProblem.create({
  title: 'Slow query', description: 'Fix it.', dbType: 'sql', schemaDefinition: 'CREATE TABLE t (a INT);',
  referenceQuery: 'SELECT a FROM t', expectedResult: [{ a: 1 }], postedBy: owner.userId, postedByRole: 'hiring_manager',
  problemType: 'company', companyId: 'COMP_A', ...change,
});

const noUnlock = async () => ({ unlocked: false });
const unlockWith = (shareCode) => async () => ({ unlocked: true, shareCode });
const access = (change, unlock, user = student) => canUseDbProblem(user, toAccessProblem({
  _id: oid(), problemType: 'company', companyId: 'COMP_A', postedBy: owner.userId, postedByRole: 'hiring_manager', visibility: 'restricted', shareCode: CODE, ...change,
}), unlock);

test('the company that posted a database challenge gets a code for it, and nobody else does', async () => {
  const challenge = await companyChallenge();
  const target = await sharing.findOwnedShareTarget(String(challenge._id), owner);
  assert.ok(target, 'the owner has no link');
  const { shareCode } = await sharing.ensureShareCode(target);
  assert.match(shareCode, /^[A-Z2-9]{8}$/);
  assert.equal(await sharing.findOwnedShareTarget(String(challenge._id), { ...owner, userId: String(oid()) }), null);
  assert.equal(await sharing.findOwnedShareTarget(String(challenge._id), { ...owner, role: 'mentor' }), null);
});

test('the code finds the challenge with its audience, and without the answer', async () => {
  await companyChallenge({ shareCode: 'CMPNYDB2', collegeIds: ['COLLEGE_A'] });
  const found = await sharing.findDbChallengeByCode('CMPNYDB2');
  assert.ok(found, 'the code opens nothing');
  assert.deepEqual([found.companyId, found.collegeIds, found.visibility], ['COMP_A', ['COLLEGE_A'], 'restricted']);
  assert.deepEqual([found.referenceQuery, found.expectedResult], [undefined, undefined]);
});

test('a challenge for no named college needs the current code', async () => {
  assert.equal((await access({}, noUnlock)).status, 404);
  assert.equal((await access({}, unlockWith(CODE))).allowed, true);
  assert.equal((await access({}, unlockWith('OLDCODE2'))).status, 404, 'a replaced code');
  assert.equal((await access({ shareRevokedAt: new Date() }, unlockWith(CODE))).status, 404, 'a revoked code');
});

test('chosen colleges still open it from their list, and the code does not let another college in', async () => {
  assert.equal((await access({ collegeIds: ['COLLEGE_A'] }, noUnlock)).allowed, true);
  assert.equal((await access({ collegeIds: ['COLLEGE_B'] }, unlockWith(CODE))).status, 404);
});

test('the code is for students: another company gains nothing from it', async () => {
  assert.equal((await access({}, unlockWith(CODE), { userId: String(oid()), role: 'hiring_manager', companyId: 'COMP_B' })).status, 404);
});
