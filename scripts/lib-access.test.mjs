import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { canViewProblem, canViewSubmission, canViewLeaderboard, canViewSkillProfile } from '../lib/access.ts';

const VALID_OID = '507f1f77bcf86cd799439011';
const VALID_OID_2 = '507f1f77bcf86cd799439012';
const VALID_OID_3 = '507f1f77bcf86cd799439013';

const mockUser = (overrides = {}) => ({
  userId: new Types.ObjectId(VALID_OID),
  role: 'student',
  collegeId: 'TEST_COLLEGE',
  emailVerified: true,
  ...overrides,
});

const mockProblem = (overrides = {}) => ({
  _id: new Types.ObjectId(VALID_OID_2),
  problemType: 'company',
  visibility: 'restricted',
  companyId: 'TEST_COMPANY',
  collegeId: null,
  collegeIds: [],
  postedBy: new Types.ObjectId(VALID_OID_3),
  postedByRole: 'hiring_manager',
  shareCode: 'ABC12345',
  shareRevokedAt: null,
  shareExpiresAt: null,
  ...overrides,
});

/**
 * A real public practice problem has no share code: the create route forces
 * visibility 'restricted' for anything a client posts, and the seeder sets no
 * share code. An 'open' flag on a share-coded problem is not public practice,
 * so `isPublicPracticeProblem` deliberately does not treat it as one.
 */
const openPracticeProblem = (overrides = {}) =>
  mockProblem({ visibility: 'open', shareCode: undefined, ...overrides });

const mockSubmission = (overrides = {}) => ({
  _id: new Types.ObjectId(VALID_OID_3),
  studentId: new Types.ObjectId(VALID_OID_3),
  problemId: new Types.ObjectId(VALID_OID_2),
  ...overrides,
});

test('canViewProblem - admin sees everything', () => {
  const user = mockUser({ role: 'admin' });
  const problem = mockProblem({ visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - owner sees their problem', () => {
  const user = mockUser({ role: 'hiring_manager' });
  const problem = mockProblem({ postedBy: user.userId, companyId: 'COMP_A' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - verified student sees open problem', () => {
  const user = mockUser({ emailVerified: true });
  const problem = openPracticeProblem();
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - unverified student cannot see open problem', () => {
  const user = mockUser({ emailVerified: false });
  const problem = openPracticeProblem();
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'EMAIL_VERIFICATION_REQUIRED');
});

test('canViewProblem - hiring manager sees own company problem', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const problem = mockProblem({ companyId: 'COMP_A', visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - hiring manager cannot see other company problem', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const problem = mockProblem({ companyId: 'COMP_B', visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'company_scope_mismatch');
});

test('canViewProblem - student sees restricted company problem with matching collegeIds', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ collegeIds: ['COLLEGE_A'], visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - student cannot see restricted company problem with non-matching collegeIds', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ collegeIds: ['COLLEGE_B'], visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'college_scope_mismatch');
});

test('canViewProblem - student CANNOT see restricted company problem with empty collegeIds', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ collegeIds: [], visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'no_college_scope');
});

test('canViewProblem - student CANNOT see restricted company problem with missing collegeIds', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ collegeIds: undefined, visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'no_college_scope');
});

test('canViewProblem - student sees restricted company problem with matching collegeIds in non-empty list', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ collegeIds: ['COLLEGE_A', 'COLLEGE_B'], visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - student CANNOT see restricted company problem with non-matching collegeIds in non-empty list', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ collegeIds: ['COLLEGE_B', 'COLLEGE_C'], visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'college_scope_mismatch');
});

test('canViewProblem - mentor sees own restricted challenge', () => {
  const user = mockUser({ role: 'mentor', collegeId: 'COLLEGE_A' });
  const problem = mockProblem({
    problemType: 'mentor_challenge',
    postedByRole: 'mentor',
    collegeId: 'COLLEGE_A',
    postedBy: user.userId,
    visibility: 'restricted',
  });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewProblem - mentor cannot see another college challenge', () => {
  const user = mockUser({ role: 'mentor', collegeId: 'COLLEGE_A' });
  const problem = mockProblem({
    problemType: 'mentor_challenge',
    postedByRole: 'mentor',
    collegeId: 'COLLEGE_B',
    visibility: 'restricted',
  });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'mentor_college_mismatch');
});

test('canViewProblem - mentor cannot see company problem', () => {
  const user = mockUser({ role: 'mentor', collegeId: 'COLLEGE_A' });
  const problem = mockProblem({ visibility: 'restricted' });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'mentor_no_company_access');
});

test('canViewProblem - student cannot view mentor challenge without a share unlock', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({
    problemType: 'mentor_challenge',
    postedByRole: 'mentor',
    collegeId: 'COLLEGE_A',
    visibility: 'restricted',
  });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
});

test('canViewProblem - student cannot see mentor challenge from another college', () => {
  const user = mockUser({ collegeId: 'COLLEGE_A' });
  const problem = mockProblem({
    problemType: 'mentor_challenge',
    postedByRole: 'mentor',
    collegeId: 'COLLEGE_B',
    visibility: 'restricted',
  });
  const result = canViewProblem(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.reason, 'student_college_mismatch');
});

test('canViewSubmission - student sees own submission', () => {
  const user = mockUser();
  const submission = mockSubmission({ studentId: user.userId });
  const problem = openPracticeProblem();
  const result = canViewSubmission(user, submission, problem);
  assert.equal(result.allowed, true);
});

test('canViewSubmission - student cannot see other student submission', () => {
  const user = mockUser();
  const submission = mockSubmission({ studentId: new Types.ObjectId() });
  const problem = openPracticeProblem();
  const result = canViewSubmission(user, submission, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
});

test('canViewSubmission - hiring manager sees submission to own company problem', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const submission = mockSubmission();
  const problem = mockProblem({ companyId: 'COMP_A' });
  const result = canViewSubmission(user, submission, problem);
  assert.equal(result.allowed, true);
});

test('canViewSubmission - hiring manager cannot see other company submission', () => {
  const user = mockUser({ role: 'hiring_manager', companyId: 'COMP_A' });
  const submission = mockSubmission();
  const problem = mockProblem({ companyId: 'COMP_B' });
  const result = canViewSubmission(user, submission, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
});

test('canViewLeaderboard - same as canViewProblem for open problem', () => {
  const user = mockUser({ emailVerified: true });
  const problem = openPracticeProblem();
  const result = canViewLeaderboard(user, problem);
  assert.equal(result.allowed, true);
});

test('canViewLeaderboard - unverified student cannot see open problem leaderboard', () => {
  const user = mockUser({ emailVerified: false });
  const problem = openPracticeProblem();
  const result = canViewLeaderboard(user, problem);
  assert.equal(result.allowed, false);
  assert.equal(result.status, 403);
});

// --- skill profile (spec 7) -------------------------------------------------
// Default private, and a refusal is the same generic 404 as everything else, so
// a private profile cannot be discovered by trying student ids.

const STUDENT = '507f1f77bcf86cd799439021';

const subject = (over = {}) => ({
  studentId: STUDENT,
  profilePublic: false,
  portfolioPublished: false,
  submittedCompanyIds: [],
  submittedCollegeIds: [],
  ...over,
});

test('a student always sees their own skill profile', () => {
  const result = canViewSkillProfile({ userId: STUDENT, role: 'student' }, subject());
  assert.equal(result.allowed, true);
  assert.equal(result.reason, 'own_profile');
});

test('a private skill profile is a 404 for everyone else', () => {
  for (const viewer of [
    { userId: VALID_OID, role: 'student' },
    { userId: VALID_OID, role: 'hiring_manager', companyId: 'COMPANY_A' },
    { userId: VALID_OID, role: 'mentor', collegeId: 'COLLEGE_A' },
  ]) {
    const result = canViewSkillProfile(viewer, subject());
    assert.equal(result.allowed, false, `${viewer.role} must not see a private profile`);
    assert.equal(result.status, 404, 'never 403: a 403 would confirm the profile exists');
  }
});

test('a company sees the profile of a student who did that company`s challenge', () => {
  const allowed = canViewSkillProfile(
    { userId: VALID_OID, role: 'hiring_manager', companyId: 'COMPANY_A' },
    subject({ submittedCompanyIds: ['COMPANY_A'] }),
  );
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.reason, 'student_submitted_to_company');

  // Another company does not, however much they would like to.
  const denied = canViewSkillProfile(
    { userId: VALID_OID, role: 'hiring_manager', companyId: 'COMPANY_B' },
    subject({ submittedCompanyIds: ['COMPANY_A'] }),
  );
  assert.equal(denied.allowed, false);
  assert.equal(denied.status, 404);

  // A hiring manager with no company at all is not a wildcard.
  const noCompany = canViewSkillProfile(
    { userId: VALID_OID, role: 'hiring_manager' },
    subject({ submittedCompanyIds: ['COMPANY_A'] }),
  );
  assert.equal(noCompany.allowed, false);
});

test('a mentor sees the profile of a student who did their college`s work', () => {
  const allowed = canViewSkillProfile(
    { userId: VALID_OID, role: 'mentor', collegeId: 'COLLEGE_A' },
    subject({ submittedCollegeIds: ['COLLEGE_A'] }),
  );
  assert.equal(allowed.allowed, true);

  const otherCollege = canViewSkillProfile(
    { userId: VALID_OID, role: 'mentor', collegeId: 'COLLEGE_B' },
    subject({ submittedCollegeIds: ['COLLEGE_A'] }),
  );
  assert.equal(otherCollege.allowed, false);
  assert.equal(otherCollege.status, 404);
});

test('what the student publishes, anyone may read', () => {
  for (const published of [{ profilePublic: true }, { portfolioPublished: true }]) {
    const result = canViewSkillProfile({ userId: VALID_OID, role: 'student' }, subject(published));
    assert.equal(result.allowed, true);
    assert.equal(result.reason, 'student_published');
  }
});

test('an admin sees a profile, and the reason says so', () => {
  const result = canViewSkillProfile({ userId: VALID_OID, role: 'admin' }, subject());
  assert.equal(result.allowed, true);
  assert.equal(result.reason, 'admin');
});
