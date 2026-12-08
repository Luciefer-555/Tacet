import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { problemsVisibleTo, dbProblemsVisibleTo, submissionsVisibleTo, dbSubmissionsVisibleTo } from '../lib/scope.ts';

const VALID_OID = '507f1f77bcf86cd799439011';

const mockUser = (overrides = {}) => ({
  userId: new Types.ObjectId(VALID_OID),
  role: 'student',
  collegeId: 'TEST_COLLEGE',
  emailVerified: true,
  ...overrides,
});

test('problemsVisibleTo - admin sees all', () => {
  const user = mockUser({ role: 'admin' });
  const result = problemsVisibleTo(user);
  assert.deepEqual(result.filter, {});
  assert.equal(result.reason, 'admin_all');
});

test('problemsVisibleTo - hiring manager with company sees company scope', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const result = problemsVisibleTo(user);
  assert.deepEqual(result.filter, { companyId: 'COMP_A' });
  assert.equal(result.reason, 'hm_company_scope');
});

test('problemsVisibleTo - hiring manager without company sees none', () => {
  const user = mockUser({ role: 'hiring_manager' });
  const result = problemsVisibleTo(user);
  assert.deepEqual(result.filter, { _id: { $exists: false } });
  assert.equal(result.reason, 'hm_no_company');
});

test('problemsVisibleTo - mentor with college sees only own challenges', () => {
  const user = mockUser({ role: 'mentor', collegeId: '507f1f77bcf86cd799439013' });
  const result = problemsVisibleTo(user);
  // Check structure - collegeId and postedBy should be ObjectIds
  assert.equal(result.filter.problemType, 'mentor_challenge');
  assert.ok(result.filter.collegeId instanceof Types.ObjectId);
  assert.ok(result.filter.postedBy instanceof Types.ObjectId);
  assert.equal(result.filter.postedByRole, 'mentor');
  assert.equal(result.reason, 'mentor_own_challenges');
});

test('problemsVisibleTo - mentor without college sees none', () => {
  const user = mockUser({ role: 'mentor', collegeId: undefined });
  const result = problemsVisibleTo(user);
  assert.deepEqual(result.filter, { _id: { $exists: false } });
  assert.equal(result.reason, 'mentor_no_college');
});

test('problemsVisibleTo - verified student sees open problems', () => {
  const user = mockUser({ emailVerified: true });
  const result = problemsVisibleTo(user);
  // Should have $or with open visibility scope
  assert.ok('$or' in result.filter);
  const scopes = result.filter.$or;
  assert.ok(Array.isArray(scopes));
  // At least one scope should be for open problems
  const openScope = scopes.find(s => s.visibility === 'open' && s.problemType === 'company');
  assert.ok(openScope, 'Should have open visibility scope');
  assert.equal(result.reason, 'student_combined');
});

test('problemsVisibleTo - unverified student does not see open problems', () => {
  const user = mockUser({ emailVerified: false });
  const result = problemsVisibleTo(user);
  // Should not have open visibility scope
  const scopes = result.filter.$or || [];
  const openScope = scopes.find(s => s.visibility === 'open' && s.problemType === 'company');
  assert.equal(openScope, undefined, 'Unverified student should not have open scope');
});

test('problemsVisibleTo - student sees restricted company problems only with non-empty collegeIds match', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const result = problemsVisibleTo(user);
  const scopes = result.filter.$or;
  // Find the restricted company scope
  const restrictedScope = scopes.find(s => s.problemType === 'company' && s.$and);
  assert.ok(restrictedScope, 'Should have restricted company scope with $and');
  // Should require collegeIds to exist, be non-empty, and include student's college
  const andConditions = restrictedScope.$and;
  assert.ok(Array.isArray(andConditions));
  const collegeIdsCondition = andConditions.find(c => 'collegeIds' in c);
  assert.ok(collegeIdsCondition, 'Should have collegeIds condition');
  assert.ok('$exists' in collegeIdsCondition.collegeIds);
  assert.ok('$ne' in collegeIdsCondition.collegeIds);
  assert.ok('$in' in collegeIdsCondition.collegeIds);
});

test('problemsVisibleTo - student with no collegeId gets no restricted scope', () => {
  const user = mockUser({ collegeId: undefined });
  const result = problemsVisibleTo(user);
  const scopes = result.filter.$or || [];
  // Should only have open scope (if verified) and no restricted scope that allows empty collegeIds
  const restrictedScope = scopes.find(s => s.problemType === 'company' && s.$and);
  assert.ok(restrictedScope, 'Should have restricted scope');
  // The collegeIds $in should be empty array, so no match
  const andConditions = restrictedScope.$and;
  const collegeIdsCondition = andConditions.find(c => 'collegeIds' in c);
  assert.ok('$in' in collegeIdsCondition.collegeIds);
  assert.deepEqual(collegeIdsCondition.collegeIds.$in, []);
});

test('dbProblemsVisibleTo - student sees restricted db problems only with non-empty collegeIds match', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const result = dbProblemsVisibleTo(user);
  const scopes = result.filter.$or;
  assert.ok(scopes.length > 0);
  // A verified student is also offered open practice problems (item 9b), so pick
  // the restricted scope by shape rather than by position.
  const scope = scopes.find((candidate) => '$and' in candidate);
  assert.ok(scope, 'the restricted scope should remain');
  const andConditions = scope.$and;
  const collegeIdsCondition = andConditions.find(c => 'collegeIds' in c);
  assert.ok(collegeIdsCondition);
  assert.ok('$exists' in collegeIdsCondition.collegeIds);
  assert.ok('$ne' in collegeIdsCondition.collegeIds);
  assert.ok('$in' in collegeIdsCondition.collegeIds);
});

test('dbProblemsVisibleTo - admin sees all', () => {
  const user = mockUser({ role: 'admin' });
  const result = dbProblemsVisibleTo(user);
  assert.deepEqual(result.filter, {});
  assert.equal(result.reason, 'admin_all');
});

test('dbProblemsVisibleTo - hiring manager sees company db problems', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const result = dbProblemsVisibleTo(user);
  assert.deepEqual(result.filter, { companyId: 'COMP_A' });
  assert.equal(result.reason, 'hm_company_scope');
});

test('dbProblemsVisibleTo - mentor sees none', () => {
  const user = mockUser({ role: 'mentor' });
  const result = dbProblemsVisibleTo(user);
  assert.deepEqual(result.filter, { _id: { $exists: false } });
  assert.equal(result.reason, 'mentor_no_db_access');
});

test('submissionsVisibleTo - student sees own', () => {
  const user = mockUser();
  const result = submissionsVisibleTo(user);
  assert.ok(result.filter.studentId instanceof Types.ObjectId);
  assert.equal(result.reason, 'student_own_submissions');
});

test('submissionsVisibleTo - admin sees all', () => {
  const user = mockUser({ role: 'admin' });
  const result = submissionsVisibleTo(user);
  assert.deepEqual(result.filter, {});
  assert.equal(result.reason, 'admin_all');
});

test('submissionsVisibleTo - hiring manager needs join', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const result = submissionsVisibleTo(user);
  assert.deepEqual(result.filter, {});
  assert.equal(result.reason, 'hm_company_submissions_requires_join');
});

test('dbSubmissionsVisibleTo - student sees own', () => {
  const user = mockUser();
  const result = dbSubmissionsVisibleTo(user);
  assert.ok(result.filter.studentId instanceof Types.ObjectId);
  assert.equal(result.reason, 'student_own_db_submissions');
});
