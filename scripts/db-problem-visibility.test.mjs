import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';

import { canUseDbProblem, toAccessProblem, DB_PROBLEM_ACCESS_FIELDS } from '../lib/access.ts';
import { dbProblemsVisibleTo } from '../lib/scope.ts';
import DbProblem from '../models/dbProblem.ts';

/**
 * Open practice database problems (item 9b). Before this, every DbProblem was
 * restricted and only college targeting or a mentor's share code could reach
 * one. These tests pin the new rule down from both ends: an open problem is
 * visible to a verified student, and a restricted one stays exactly as hidden
 * as it was.
 */

const STUDENT = '507f1f77bcf86cd799439011';
const OWNER = '507f1f77bcf86cd799439013';

const student = (overrides = {}) => ({
  userId: STUDENT,
  role: 'student',
  collegeId: 'COLLEGE_A',
  emailVerified: true,
  ...overrides,
});

const neverUnlocked = async () => ({ unlocked: false });

const openDbProblem = (overrides = {}) => ({
  _id: '507f1f77bcf86cd799439012',
  problemType: 'company',
  visibility: 'open',
  postedBy: OWNER,
  postedByRole: 'admin',
  collegeIds: [],
  ...overrides,
});

test('the model stores a visibility, restricted by default', () => {
  const doc = new DbProblem({
    title: 'Top customers', description: 'x', dbType: 'sql',
    schemaDefinition: 'CREATE TABLE t (a INT);', referenceQuery: 'SELECT a FROM t;',
    postedBy: new Types.ObjectId(OWNER), postedByRole: 'hiring_manager',
  });
  assert.equal(doc.visibility, 'restricted', 'an unspecified database problem must stay restricted');
});

test('the model accepts an open problem posted by the system owner', async () => {
  const doc = new DbProblem({
    title: 'Top customers', description: 'x', dbType: 'sql',
    schemaDefinition: 'CREATE TABLE t (a INT);', referenceQuery: 'SELECT a FROM t;',
    postedBy: new Types.ObjectId(OWNER), postedByRole: 'admin', visibility: 'open',
  });
  await doc.validate();
  assert.equal(doc.visibility, 'open');
  assert.equal(doc.postedByRole, 'admin');
});

test('the model rejects a visibility it does not know', async () => {
  const doc = new DbProblem({
    title: 'x', description: 'x', dbType: 'sql',
    schemaDefinition: 'CREATE TABLE t (a INT);', referenceQuery: 'SELECT a FROM t;',
    postedBy: new Types.ObjectId(OWNER), postedByRole: 'admin', visibility: 'public',
  });
  await assert.rejects(() => doc.validate(), /visibility/);
});

test('the access field list carries visibility, or every check reads undefined', () => {
  assert.match(DB_PROBLEM_ACCESS_FIELDS, /\bvisibility\b/);
});

test('toAccessProblem passes a database problem visibility through', () => {
  assert.equal(toAccessProblem({ _id: 'x', visibility: 'open' }).visibility, 'open');
});

test('a verified student may use an open database problem', async () => {
  const result = await canUseDbProblem(student(), openDbProblem(), neverUnlocked);
  assert.equal(result.allowed, true);
});

test('an unverified student may not use an open database problem', async () => {
  const result = await canUseDbProblem(student({ emailVerified: false }), openDbProblem(), neverUnlocked);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'EMAIL_VERIFICATION_REQUIRED');
});

test('a restricted database problem stays hidden from a student with no college match', async () => {
  const result = await canUseDbProblem(
    student(),
    openDbProblem({ visibility: 'restricted', postedByRole: 'hiring_manager', companyId: 'COMP_A', collegeIds: [] }),
    neverUnlocked
  );
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404, 'denial must be a generic 404, never a 403');
});

test('a restricted database problem reaches a targeted student', async () => {
  const result = await canUseDbProblem(
    student(),
    openDbProblem({ visibility: 'restricted', postedByRole: 'hiring_manager', companyId: 'COMP_A', collegeIds: ['COLLEGE_A'] }),
    neverUnlocked
  );
  assert.equal(result.allowed, true);
});

test('a mentor database challenge still needs a share unlock, open or not', async () => {
  const mentorChallenge = openDbProblem({
    visibility: 'open',
    problemType: 'mentor_challenge',
    postedByRole: 'mentor',
    collegeId: 'COLLEGE_A',
    shareCode: 'DBSHARE1',
  });
  const denied = await canUseDbProblem(student(), mentorChallenge, neverUnlocked);
  assert.equal(denied.allowed, false, 'visibility must not bypass the share-code rule');
  const allowed = await canUseDbProblem(student(), mentorChallenge, async () => ({ unlocked: true, shareCode: 'DBSHARE1' }));
  assert.equal(allowed.allowed, true);
});

test('the listing scope offers open database problems to a verified student only', () => {
  const verified = dbProblemsVisibleTo(student());
  const openScope = verified.filter.$or.find((scope) => scope.visibility === 'open');
  assert.ok(openScope, 'a verified student should be offered open database problems');
  assert.equal(openScope.problemType, 'company');

  const unverified = dbProblemsVisibleTo(student({ emailVerified: false }));
  assert.ok(
    !unverified.filter.$or.some((scope) => scope.visibility === 'open'),
    'an unverified student must not be offered open database problems'
  );
});

test('the listing scope still requires a non-empty college match for restricted problems', () => {
  const result = dbProblemsVisibleTo(student());
  const restricted = result.filter.$or.find((scope) => scope.$and);
  assert.ok(restricted, 'the restricted scope should remain');
  const collegeIds = restricted.$and.find((clause) => 'collegeIds' in clause).collegeIds;
  assert.deepEqual(collegeIds.$in, ['COLLEGE_A']);
  assert.deepEqual(collegeIds.$ne, []);
  assert.equal(collegeIds.$exists, true);
});

test('a student with no college is offered no restricted database problem', () => {
  const result = dbProblemsVisibleTo(student({ collegeId: undefined }));
  const restricted = result.filter.$or.find((scope) => scope.$and);
  if (restricted) {
    const collegeIds = restricted.$and.find((clause) => 'collegeIds' in clause).collegeIds;
    assert.deepEqual(collegeIds.$in, [], 'no college means no college match');
  }
});

test('mentors and company managers keep their own database scopes', () => {
  assert.deepEqual(dbProblemsVisibleTo(student({ role: 'admin' })).filter, {});
  assert.deepEqual(
    dbProblemsVisibleTo(student({ role: 'hiring_manager', companyId: 'COMP_A' })).filter,
    { companyId: 'COMP_A' }
  );
  assert.deepEqual(dbProblemsVisibleTo(student({ role: 'mentor' })).filter, { _id: { $exists: false } });
});
