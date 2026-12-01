import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { canSubmitToProblem } from '../lib/access.ts';


const studentId = '507f1f77bcf86cd799439011';
const mentorId = '507f1f77bcf86cd799439013';
const student = { userId: studentId, role: 'student', collegeId: 'COLLEGE_A', emailVerified: true };

const classlessMentorChallenge = (overrides = {}) => ({
  _id: '507f1f77bcf86cd799439012',
  problemType: 'class_assignment',
  visibility: 'restricted',
  collegeId: 'COLLEGE_A',
  postedBy: mentorId,
  postedByRole: 'mentor',
  shareCode: 'ABCDEFGH',
  shareRevokedAt: null,
  ...overrides,
});

const noMembership = async () => false;
const member = async () => true;
const noUnlock = async () => ({ unlocked: false });
const unlockWith = (shareCode) => async () => ({ unlocked: true, shareCode });

test('same-college student without the share code cannot use a classless mentor challenge (generic 404)', async () => {
  const result = await canSubmitToProblem(student, classlessMentorChallenge(), noMembership, noUnlock);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.body, undefined, 'denial must not explain why');
});

test('a valid share-code unlock grants access', async () => {
  const result = await canSubmitToProblem(student, classlessMentorChallenge(), noMembership, unlockWith('ABCDEFGH'));
  assert.equal(result.allowed, true);
});

test('revoked links and unlocks from a replaced code are denied', async () => {
  assert.equal((await canSubmitToProblem(student, classlessMentorChallenge({ shareRevokedAt: new Date() }), noMembership, unlockWith('ABCDEFGH'))).allowed, false);
  assert.equal((await canSubmitToProblem(student, classlessMentorChallenge({ shareCode: 'NEWCQDE2' }), noMembership, unlockWith('ABCDEFGH'))).allowed, false);
});

test('approved class membership does not grant access without a code', async () => {
  const problem = classlessMentorChallenge({ classId: new Types.ObjectId().toString() });
  assert.equal((await canSubmitToProblem(student, problem, member, noUnlock)).allowed, false);
  const denied = await canSubmitToProblem(student, problem, noMembership, noUnlock);
  assert.equal(denied.allowed, false);
  assert.equal(denied.status, 404);
});

test('students from another college are denied even with an unlock', async () => {
  const result = await canSubmitToProblem({ ...student, collegeId: 'COLLEGE_B' }, classlessMentorChallenge(), noMembership, unlockWith('ABCDEFGH'));
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
});


test('owner scope: mentors see only problems they posted in their college; hiring managers their company', async () => {
  const { ownedProblemFilter } = await import('../lib/scope.ts');
  const mentorFilter = ownedProblemFilter({ userId: mentorId, role: 'mentor', collegeId: 'COLLEGE_A' });
  assert.equal(String(mentorFilter.postedBy), mentorId);
  assert.ok(mentorFilter.postedBy instanceof Types.ObjectId);
  assert.equal(mentorFilter.postedByRole, 'mentor');
  assert.equal(mentorFilter.collegeId, 'COLLEGE_A');
  assert.deepEqual(ownedProblemFilter({ userId: mentorId, role: 'hiring_manager', companyId: 'COMP_1' }), { companyId: 'COMP_1' });
  assert.equal(ownedProblemFilter({ userId: mentorId, role: 'mentor' }), null, 'a mentor without a college owns nothing');
  assert.equal(ownedProblemFilter({ userId: mentorId, role: 'hiring_manager' }), null);
  assert.equal(ownedProblemFilter({ userId: studentId, role: 'student', collegeId: 'COLLEGE_A' }), null);
});

test('database problems: company targeting remains; mentor challenges require share code', async () => {
  const { canUseWithoutShareCode, toAccessProblem } = await import('../lib/access.ts');
  const company = toAccessProblem({ _id: '507f1f77bcf86cd799439014', problemType: 'company', companyId: 'COMP', collegeIds: ['COLLEGE_A'], postedBy: mentorId, postedByRole: 'hiring_manager' });
  assert.equal((await canUseWithoutShareCode(student, company, noMembership)).allowed, true, 'targeted college, no unlock needed');
  const otherCollege = toAccessProblem({ _id: '507f1f77bcf86cd799439015', problemType: 'company', companyId: 'COMP', collegeIds: ['COLLEGE_B'] });
  assert.equal((await canUseWithoutShareCode(student, otherCollege, noMembership)).status, 404);
  const classProblem = toAccessProblem({ _id: '507f1f77bcf86cd799439016', problemType: 'class_assignment', collegeId: 'COLLEGE_A', classId: '507f1f77bcf86cd799439017', postedBy: mentorId, postedByRole: 'mentor' });
  assert.equal((await canUseWithoutShareCode(student, classProblem, noMembership)).allowed, false, 'class problems need approved membership');
  assert.equal((await canUseWithoutShareCode(student, classProblem, member)).allowed, false);
});

test('mentor database challenges open by share code; hiring-manager database problems keep college targeting', async () => {
  const { canUseDbProblem, toAccessProblem } = await import('../lib/access.ts');
  const mentorDb = toAccessProblem({ _id: '507f1f77bcf86cd799439018', problemType: 'class_assignment', collegeId: 'COLLEGE_A', postedBy: mentorId, postedByRole: 'mentor', shareCode: 'ABCDEFGH' });
  const denied = await canUseDbProblem(student, mentorDb, noMembership, noUnlock);
  assert.equal(denied.allowed, false, 'same college without the code is denied');
  assert.equal(denied.status, 404);
  assert.equal((await canUseDbProblem(student, mentorDb, noMembership, unlockWith('ABCDEFGH'))).allowed, true);
  assert.equal((await canUseDbProblem(student, mentorDb, noMembership, unlockWith('OLDCODE2'))).allowed, false, 'unlock from a replaced code');
  assert.equal((await canUseDbProblem(student, { ...mentorDb, shareRevokedAt: new Date() }, noMembership, unlockWith('ABCDEFGH'))).allowed, false, 'revoked');
  assert.equal((await canUseDbProblem(student, { ...mentorDb, classId: '507f1f77bcf86cd799439017' }, member, noUnlock)).allowed, false, 'class membership alone does not grant access');
  assert.equal((await canUseDbProblem({ ...student, collegeId: 'COLLEGE_B' }, mentorDb, noMembership, unlockWith('ABCDEFGH'))).allowed, false, 'other college');
  const owner = { userId: mentorId, role: 'mentor', collegeId: 'COLLEGE_A' };
  assert.equal((await canUseDbProblem(owner, mentorDb, noMembership, noUnlock)).allowed, true, 'owner keeps access');
  const company = toAccessProblem({ _id: '507f1f77bcf86cd799439014', problemType: 'company', companyId: 'COMP', collegeIds: ['COLLEGE_A'], postedByRole: 'hiring_manager' });
  assert.equal((await canUseDbProblem(student, company, noMembership, noUnlock)).allowed, true, 'targeted college, no code needed');
});
