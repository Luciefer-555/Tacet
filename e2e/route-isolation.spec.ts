import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import { expect, test } from '@playwright/test';
import { appOrigin } from './env';
import { resetAndSeedE2eDatabase } from './support/seed';
import { e2ePassword, e2eProfiles } from './support/accounts';
import bcrypt from 'bcryptjs';

const testMongoUriEnv = 'E2E_TEST_MONGODB_URI';

type SeededUser = {
  userId: string;
  role: 'student' | 'hiringManager' | 'mentor';
  username: string;
  profileId: string;
  companyId?: string;
};

const seededUsers = {} as Record<'student' | 'hiringManager' | 'mentor', SeededUser> & { studentB: SeededUser };
let seedConnection: Connection | undefined;

const roleMap: Record<string, 'student' | 'hiringManager' | 'mentor'> = {
  student: 'student',
  hiringManager: 'hiringManager',
  mentor: 'mentor',
};

function assertTestDatabase(uri: string): string {
  const name = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''));
  if (!/test/i.test(name)) throw new Error(`Refusing non-test database name: ${name}`);
  return name;
}

test.beforeAll(async () => {
  const testMongoUri = process.env[testMongoUriEnv];
  if (!testMongoUri) throw new Error('Global setup did not provide the isolated E2E MongoDB URI.');
  assertTestDatabase(testMongoUri);
  seedConnection = await mongoose.createConnection(testMongoUri).asPromise();
  await resetAndSeedE2eDatabase(seedConnection);

  for (const key of ['student', 'hiringManager', 'mentor'] as const) {
    const profileKey = key === 'hiringManager' ? 'hiringManager' : key;
    const user = await seedConnection.collection('users').findOne({ profileId: e2eProfiles[profileKey] });
    if (!user) throw new Error(`Global setup did not seed the ${key} test user.`);
    seededUsers[key] = {
      userId: user._id.toString(),
      username: user.username,
      profileId: user.profileId,
      role: roleMap[user.role] ?? user.role,
      companyId: user.companyId,
    };
  }
  const secondStudent = await seedConnection.collection('users').findOne({ profileId: e2eProfiles.studentB });
  if (!secondStudent) throw new Error('Global setup did not seed the second student test user.');
  seededUsers.studentB = {
    userId: secondStudent._id.toString(),
    username: secondStudent.username,
    profileId: secondStudent.profileId,
    role: 'student',
  };
});

test.afterAll(async () => { await seedConnection?.close(); });

async function loginRequest(role: 'student' | 'hiringManager' | 'mentor') {
  const user = seededUsers[role];
  const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profileId: user.profileId, password: e2ePassword }),
  });
  expect(loginResponse.status).toBe(200);
  const cookie = loginResponse.headers.get('set-cookie') || '';
  const profileResponse = await fetch(`${appOrigin}/api/user/me`, {
    headers: { cookie },
  });
  expect(profileResponse.status).toBe(200);
  expect((await profileResponse.json()).user.role).toBe(user.role);
  return { user, cookie };
}

async function createProblem(hm: { cookie: string; user: SeededUser }, problem: any) {
  const response = await fetch(`${appOrigin}/api/problems/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: hm.cookie },
    body: JSON.stringify(problem),
  });
  return response;
}

async function createDbProblem(hm: { cookie: string; user: SeededUser }, problem: any) {
  const response = await fetch(`${appOrigin}/api/db-problems/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: hm.cookie },
    body: JSON.stringify(problem),
  });
  return response;
}

async function seedProblemDirectly(problem: any) {
  const now = new Date();
  const result = await seedConnection!.collection('problems').insertOne({
    ...problem,
    createdAt: now,
    updatedAt: now,
  });
  return result.insertedId.toString();
}

async function seedDbProblemDirectly(problem: any) {
  const now = new Date();
  const result = await seedConnection!.collection('dbproblems').insertOne({
    ...problem,
    createdAt: now,
    updatedAt: now,
  });
  return result.insertedId.toString();
}

// ============================================================================
// 1. Company A vs Company B isolation
// ============================================================================
test.describe('@smoke Company isolation: Company A problem invisible to Company B', () => {
  let hmA: { cookie: string; user: SeededUser };
  let hmB: { cookie: string; user: SeededUser };
  let restrictedProblemId: string;

  test.beforeAll(async () => {
    hmA = await loginRequest('hiringManager');

    // Create Company B hiring manager
    const passwordHash = await bcrypt.hash(e2ePassword, 12);
    const hmBUserId = new mongoose.Types.ObjectId();
    await seedConnection!.collection('users').insertOne({
      _id: hmBUserId,
      username: 'HM CompanyB',
      profileId: 'tacet@E2E_HM_B',
      email: 'hm-companyb@example.test',
      phone: '+15550000008',
      role: 'hiring_manager',
      companyId: 'COMP_E2E_COMPANY_B',
      passwordHash,
      emailVerified: true,
      joinedAt: new Date(),
    });
    await seedConnection!.collection('companies').insertOne({
      companyId: 'COMP_E2E_COMPANY_B',
      name: 'Company B',
      createdBy: hmBUserId,
      createdAt: new Date(),
    });

    const loginResponseB = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_HM_B', password: e2ePassword }),
    });
    expect(loginResponseB.status).toBe(200);
    const hmBUser: SeededUser = {
      userId: hmBUserId.toString(),
      username: 'HM CompanyB',
      profileId: 'tacet@E2E_HM_B',
      role: 'hiringManager',
      companyId: 'COMP_E2E_COMPANY_B',
    };
    hmB = {
      user: hmBUser,
      cookie: loginResponseB.headers.get('set-cookie') || '',
    };

    // Create restricted problem owned by Company A
    const problemResponse = await createProblem(hmA, {
      title: 'Company A Restricted Problem',
      description: 'Only Company A should see this',
      difficulty: 'Medium',
      status: 'open',
      visibility: 'restricted',
      companyId: hmA.user.companyId || 'COMP_E2E_TEST',
      problemType: 'company',
      problemFormat: 'coding',
      gradingMode: 'stdin_stdout',
      language: 'python',
      enabledLanguages: ['python'],
      testCases: [{ input: '1', expectedOutput: '1', hidden: false }],
      referenceSolution: 'print(input())',
      requiredSkills: [{ name: 'Basic I/O', weight: 1 }],
    });
    expect(problemResponse.status).toBe(201);
    const problemData = await problemResponse.json();
    restrictedProblemId = problemData.problem._id;
  });

  test('@smoke list: Company B hiring manager does not see Company A restricted problem', async () => {
    const response = await fetch(`${appOrigin}/api/problems`, {
      headers: { cookie: hmB.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    const problemIds = data.problems.map((p: any) => p.id);
    expect(problemIds).not.toContain(restrictedProblemId);
  });

  test('@smoke [id]: Company B hiring manager gets 404 for Company A restricted problem', async () => {
    const response = await fetch(`${appOrigin}/api/problems/${restrictedProblemId}`, {
      headers: { cookie: hmB.cookie },
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  test('@smoke run: Company B student denied run on Company A restricted problem', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: restrictedProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  test('@smoke submit: Company B student denied submit on Company A restricted problem', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: restrictedProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  // Positive controls: Company A (same company) gets success on the same fixture
  test('@smoke list: Company A hiring manager sees Company A restricted problem', async () => {
    const response = await fetch(`${appOrigin}/api/problems`, {
      headers: { cookie: hmA.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    const problemIds = data.problems.map((p: any) => p.id);
    expect(problemIds).toContain(restrictedProblemId);
  });

  test('@smoke [id]: Company A hiring manager gets 200 for Company A restricted problem', async () => {
    const response = await fetch(`${appOrigin}/api/problems/${restrictedProblemId}`, {
      headers: { cookie: hmA.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.problem._id).toBe(restrictedProblemId);
  });

  test('@smoke run: Company A student allowed run on Company A restricted problem', async () => {
    const student = await loginRequest('student');
    // Create share unlock for the student (no shareCode needed for programmatic unlock)
    await seedConnection!.collection('problemunlocks').updateOne(
      { userId: new mongoose.Types.ObjectId(student.user.userId), problemId: new mongoose.Types.ObjectId(restrictedProblemId) },
      { $set: { createdAt: new Date() } },
      { upsert: true }
    );
    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: restrictedProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
  });

  test('@smoke submit: Company A student allowed submit on Company A restricted problem', async () => {
    const student = await loginRequest('student');
    // Create share unlock for the student (upsert to avoid duplicate key error)
    await seedConnection!.collection('problemunlocks').updateOne(
      { userId: new mongoose.Types.ObjectId(student.user.userId), problemId: new mongoose.Types.ObjectId(restrictedProblemId) },
      { $set: { createdAt: new Date() } },
      { upsert: true }
    );
    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: restrictedProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.success).toBe(true);
  });
});

// ============================================================================
// 2. College X vs College Y isolation
// ============================================================================
test.describe('@smoke College isolation: College X problem invisible to College Y', () => {
  let hm: { cookie: string; user: SeededUser };
  let collegeXProblemId: string;
  let collegeYProblemId: string;
  let collegeYStudentCookie: string;

  test.beforeAll(async () => {
    hm = await loginRequest('hiringManager');

    // Create problem restricted to E2E_TEST_COLLEGE (College X)
    const problemXResponse = await createProblem(hm, {
      title: 'College X Restricted Problem',
      description: 'Only College X students should see this',
      difficulty: 'Medium',
      status: 'open',
      visibility: 'restricted',
      companyId: hm.user.companyId || 'COMP_E2E_TEST',
      collegeIds: ['E2E_TEST_COLLEGE'],
      problemType: 'company',
      problemFormat: 'coding',
      gradingMode: 'stdin_stdout',
      language: 'python',
      enabledLanguages: ['python'],
      testCases: [{ input: '1', expectedOutput: '1', hidden: false }],
      referenceSolution: 'print(input())',
      requiredSkills: [{ name: 'Basic I/O', weight: 1 }],
    });
    expect(problemXResponse.status).toBe(201);
    const problemXData = await problemXResponse.json();
    collegeXProblemId = problemXData.problem._id;

    // Create a student for College Y (OTHER_COLLEGE) first, so the college exists for validation
    const passwordHash = await bcrypt.hash(e2ePassword, 12);
    const studentYId = new mongoose.Types.ObjectId();
    await seedConnection!.collection('users').insertOne({
      _id: studentYId,
      username: 'Student College Y',
      profileId: 'tacet@E2E_STUDENT_Y',
      email: 'student-y@example.test',
      phone: '+15550000009',
      role: 'student',
      collegeId: 'OTHER_COLLEGE',
      passwordHash,
      emailVerified: true,
      joinedAt: new Date(),
    });
    const loginResponseY = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_STUDENT_Y', password: e2ePassword }),
    });
    expect(loginResponseY.status).toBe(200);
    collegeYStudentCookie = loginResponseY.headers.get('set-cookie') || '';

    // Create problem restricted to OTHER_COLLEGE (College Y)
    // Now the college exists in the DB with a student, so validation passes
    const problemYResponse = await createProblem(hm, {
      title: 'College Y Restricted Problem',
      description: 'Only College Y students should see this',
      difficulty: 'Medium',
      status: 'open',
      visibility: 'restricted',
      companyId: hm.user.companyId || 'COMP_E2E_TEST',
      collegeIds: ['OTHER_COLLEGE'],
      problemType: 'company',
      problemFormat: 'coding',
      gradingMode: 'stdin_stdout',
      language: 'python',
      enabledLanguages: ['python'],
      testCases: [{ input: '1', expectedOutput: '1', hidden: false }],
      referenceSolution: 'print(input())',
      requiredSkills: [{ name: 'Basic I/O', weight: 1 }],
    });
    expect(problemYResponse.status).toBe(201);
    const problemYData = await problemYResponse.json();
    collegeYProblemId = problemYData.problem._id;
  });

  test('@smoke list: Student from College X sees College X problem, not College Y', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    const problemIds = data.problems.map((p: any) => p.id);
    expect(problemIds).toContain(collegeXProblemId);
    expect(problemIds).not.toContain(collegeYProblemId);
  });

  test('@smoke [id]: Student from College Y gets 404 for College X problem', async () => {
    const response = await fetch(`${appOrigin}/api/problems/${collegeXProblemId}`, {
      headers: { cookie: collegeYStudentCookie },
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  test('@smoke run: Student from College Y denied run on College X problem', async () => {
    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: collegeYStudentCookie },
      body: JSON.stringify({ problemId: collegeXProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  test('@smoke submit: Student from College Y denied submit on College X problem', async () => {
    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: collegeYStudentCookie },
      body: JSON.stringify({ problemId: collegeXProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  // Positive controls: College X student (same college) gets success on the same fixture
  test('@smoke [id]: College X student gets 200 for College X problem', async () => {
    const student = await loginRequest('student');
    // Create share unlock for the student (required for restricted company problem access)
    await seedConnection!.collection('problemunlocks').updateOne(
      { userId: new mongoose.Types.ObjectId(student.user.userId), problemId: new mongoose.Types.ObjectId(collegeXProblemId) },
      { $set: { createdAt: new Date() } },
      { upsert: true }
    );
    const response = await fetch(`${appOrigin}/api/problems/${collegeXProblemId}`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.problem._id).toBe(collegeXProblemId);
  });

  test('@smoke run: College X student allowed run on College X problem', async () => {
    const student = await loginRequest('student');
    // Create share unlock for the student
    await seedConnection!.collection('problemunlocks').updateOne(
      { userId: new mongoose.Types.ObjectId(student.user.userId), problemId: new mongoose.Types.ObjectId(collegeXProblemId) },
      { $set: { createdAt: new Date() } },
      { upsert: true }
    );
    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: collegeXProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
  });

  test('@smoke submit: College X student allowed submit on College X problem', async () => {
    const student = await loginRequest('student');
    // Create share unlock for the student
    await seedConnection!.collection('problemunlocks').updateOne(
      { userId: new mongoose.Types.ObjectId(student.user.userId), problemId: new mongoose.Types.ObjectId(collegeXProblemId) },
      { $set: { createdAt: new Date() } },
      { upsert: true }
    );
    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: collegeXProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.success).toBe(true);
  });
});

// ============================================================================
// 3. Open problem: verified vs unverified student
// ============================================================================
test.describe('@smoke Open problem: verified student can access, unverified cannot', () => {
  let hm: { cookie: string; user: SeededUser };
  let openProblemId: string;

  test.beforeAll(async () => {
    hm = await loginRequest('hiringManager');
    // Seed open problem directly (API rejects visibility:open)
    // No timeLimit - otherwise it requires a test session to be started first
    openProblemId = await seedProblemDirectly({
      title: 'Open Practice Problem',
      description: 'Public practice for all verified students',
      difficulty: 'Easy',
      status: 'open',
      visibility: 'open',
      sourceUrl: 'https://example.com/open-problem',
      sourceLicence: 'MIT',
      hintsEnabled: false,
      problemType: 'company',
      problemFormat: 'coding',
      gradingMode: 'stdin_stdout',
      language: 'python',
      enabledLanguages: ['python'],
      testCases: [{ input: 'hello', expectedOutput: 'olleh', hidden: false }],
      referenceSolution: 'print(input()[::-1])',
      postedBy: hm.user.userId,
      postedByRole: 'hiring_manager',
      requiredSkills: [{ name: 'Basic I/O', weight: 1 }],
    });
  });

  test('@smoke list: Verified student sees open problem', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems/open`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    const problemIds = data.problems.map((p: any) => p.id);
    expect(problemIds).toContain(openProblemId);
  });

  test('@smoke [id]: Verified student can access open problem', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems/${openProblemId}`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.problem._id).toBe(openProblemId);
  });

  test('@smoke run: Verified student can run open problem', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: openProblemId, code: 'print(input()[::-1])', language: 'python' }),
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
  });

  test('@smoke submit: Verified student can submit to open problem', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: openProblemId, code: 'print(input()[::-1])', language: 'python' }),
    });
    const data = await response.json();
    expect(response.status).toBe(201);
    expect(data.success).toBe(true);
  });

  // Regression test: open problem with no collegeIds is STILL visible to verified student
  test('@smoke regression: Open problem with no collegeIds visible to verified student', async () => {
    // The openProblemId was seeded without collegeIds (undefined)
    // It should still be visible because visibility:'open' bypasses collegeIds check
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems/${openProblemId}`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.problem._id).toBe(openProblemId);
  });

  test('@smoke list: Unverified student gets 403 for open problems', async () => {
    // Create unverified student
    const passwordHash = await bcrypt.hash(e2ePassword, 12);
    const unverifiedId = new mongoose.Types.ObjectId();
    await seedConnection!.collection('users').insertOne({
      _id: unverifiedId,
      username: 'Unverified Student',
      profileId: 'tacet@E2E_UNVERIFIED',
      email: 'unverified@example.test',
      phone: '+15550000010',
      role: 'student',
      collegeId: 'E2E_TEST_COLLEGE',
      passwordHash,
      emailVerified: false,
      joinedAt: new Date(),
    });
    const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_UNVERIFIED', password: e2ePassword }),
    });
    expect(loginResponse.status).toBe(200);
    const cookie = loginResponse.headers.get('set-cookie') || '';

    const response = await fetch(`${appOrigin}/api/problems/open`, {
      headers: { cookie },
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.code).toBe('EMAIL_VERIFICATION_REQUIRED');
  });

  test('@smoke [id]: Unverified student gets 403 for open problem', async () => {
    const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_UNVERIFIED', password: e2ePassword }),
    });
    const cookie = loginResponse.headers.get('set-cookie') || '';

    const response = await fetch(`${appOrigin}/api/problems/${openProblemId}`, {
      headers: { cookie },
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.code).toBe('EMAIL_VERIFICATION_REQUIRED');
  });

  test('@smoke run: Unverified student gets 403 for open problem run', async () => {
    const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_UNVERIFIED', password: e2ePassword }),
    });
    const cookie = loginResponse.headers.get('set-cookie') || '';

    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ problemId: openProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.code).toBe('EMAIL_VERIFICATION_REQUIRED');
  });

  test('@smoke submit: Unverified student gets 403 for open problem submit', async () => {
    const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_UNVERIFIED', password: e2ePassword }),
    });
    const cookie = loginResponse.headers.get('set-cookie') || '';

    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ problemId: openProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.code).toBe('EMAIL_VERIFICATION_REQUIRED');
  });
});

// ============================================================================
// 4. DbProblem with no collegeIds: hidden from students
// ============================================================================
test.describe('@smoke DbProblem with no collegeIds: hidden from students', () => {
  let hm: { cookie: string; user: SeededUser };
  let noCollegeIdsDbProblemId: string;

  test.beforeAll(async () => {
    hm = await loginRequest('hiringManager');
    // Seed DbProblem with empty collegeIds directly
    noCollegeIdsDbProblemId = await seedDbProblemDirectly({
      title: 'DbProblem No CollegeIds',
      description: 'A dbProblem with no collegeIds should be hidden',
      difficulty: 'Medium',
      dbType: 'sql',
      schemaDefinition: 'CREATE TABLE t (id INT); INSERT INTO t VALUES (1);',
      referenceQuery: 'SELECT * FROM t;',
      expectedResult: [{ id: 1 }],
      resultComparisonMode: 'unordered',
      status: 'open',
      postedBy: new mongoose.Types.ObjectId(hm.user.userId),
      postedByRole: 'hiring_manager',
      problemType: 'company',
      companyId: hm.user.companyId || 'COMP_E2E_TEST',
      collegeIds: [], // Empty collegeIds
    });
  });

  test('@smoke list: Student does not see DbProblem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    const problemIds = data.problems.map((p: any) => p.id);
    expect(problemIds).not.toContain(noCollegeIdsDbProblemId);
  });

  test('@smoke [id]: Student gets 404 for DbProblem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/db-problems/${noCollegeIdsDbProblemId}`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Database problem not found.');
  });

  test('@smoke mongo-preview: Student denied mongo-preview for DbProblem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/db-problems/${noCollegeIdsDbProblemId}/mongo-preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ query: 'db.t.find()' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Database problem not found.');
  });

  test('@smoke db-submissions/create: Student denied submit for DbProblem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/db-submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: noCollegeIdsDbProblemId, query: 'SELECT * FROM t;' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Database problem not found.');
  });
});

// ============================================================================
// 6. Regular company Problem with no collegeIds: hidden from students
// ============================================================================
test.describe('@smoke Regular company Problem with no collegeIds: hidden from students', () => {
  let hm: { cookie: string; user: SeededUser };
  let noCollegeIdsProblemId: string;

  test.beforeAll(async () => {
    hm = await loginRequest('hiringManager');
    // Seed regular company Problem with empty collegeIds directly
    noCollegeIdsProblemId = await seedProblemDirectly({
      title: 'Regular Problem No CollegeIds',
      description: 'A regular company problem with no collegeIds should be hidden',
      difficulty: 'Medium',
      status: 'open',
      visibility: 'restricted',
      companyId: hm.user.companyId || 'COMP_E2E_TEST',
      collegeIds: [], // Empty collegeIds
      problemType: 'company',
      problemFormat: 'coding',
      gradingMode: 'stdin_stdout',
      language: 'python',
      enabledLanguages: ['python'],
      testCases: [{ input: '1', expectedOutput: '1', hidden: false }],
      referenceSolution: 'print(input())',
      postedBy: hm.user.userId,
      postedByRole: 'hiring_manager',
      requiredSkills: [{ name: 'Basic I/O', weight: 1 }],
    });
  });

  test('@smoke list: Student does not see regular Problem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    const problemIds = data.problems.map((p: any) => p.id);
    expect(problemIds).not.toContain(noCollegeIdsProblemId);
  });

  test('@smoke [id]: Student gets 404 for regular Problem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/problems/${noCollegeIdsProblemId}`, {
      headers: { cookie: student.cookie },
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  test('@smoke run: Student denied run for regular Problem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/submissions/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: noCollegeIdsProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });

  test('@smoke submit: Student denied submit for regular Problem with empty collegeIds', async () => {
    const student = await loginRequest('student');
    const response = await fetch(`${appOrigin}/api/submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: student.cookie },
      body: JSON.stringify({ problemId: noCollegeIdsProblemId, code: 'print(1)', language: 'python' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Problem not found.');
  });
});

// ============================================================================
// 5. db-submissions/create: student with no access denied, nothing written
// ============================================================================
test.describe('@smoke db-submissions/create: access denied, no DB write', () => {
  let hm: { cookie: string; user: SeededUser };
  let restrictedDbProblemId: string;

  test.beforeAll(async () => {
    hm = await loginRequest('hiringManager');
    // Seed restricted DbProblem with collegeIds targeting E2E_TEST_COLLEGE
    restrictedDbProblemId = await seedDbProblemDirectly({
      title: 'Restricted DbProblem',
      description: 'Company-restricted dbProblem',
      difficulty: 'Medium',
      dbType: 'sql',
      schemaDefinition: 'CREATE TABLE t (id INT); INSERT INTO t VALUES (1);',
      referenceQuery: 'SELECT * FROM t;',
      expectedResult: [{ id: 1 }],
      resultComparisonMode: 'unordered',
      status: 'open',
      postedBy: new mongoose.Types.ObjectId(hm.user.userId),
      postedByRole: 'hiring_manager',
      problemType: 'company',
      companyId: hm.user.companyId || 'COMP_E2E_TEST',
      collegeIds: ['E2E_TEST_COLLEGE'], // Only accessible to E2E_TEST_COLLEGE
    });
  });

  test('@smoke Student from wrong college denied, no submission created', async () => {
    // Student from CAMPUS_DEFAULT (not E2E_TEST_COLLEGE) - need to create one
    const passwordHash = await bcrypt.hash(e2ePassword, 12);
    const studentWrongId = new mongoose.Types.ObjectId();
    await seedConnection!.collection('users').insertOne({
      _id: studentWrongId,
      username: 'Student Wrong College',
      profileId: 'tacet@E2E_STUDENT_WRONG',
      email: 'student-wrong@example.test',
      phone: '+15550000011',
      role: 'student',
      collegeId: 'CAMPUS_DEFAULT',
      passwordHash: await bcrypt.hash(e2ePassword, 12),
      emailVerified: true,
      joinedAt: new Date(),
    });
    const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_STUDENT_WRONG', password: e2ePassword }),
    });
    expect(loginResponse.status).toBe(200);
    const cookie = loginResponse.headers.get('set-cookie') || '';

    const initialCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: restrictedDbProblemId });

    const response = await fetch(`${appOrigin}/api/db-submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ problemId: restrictedDbProblemId, query: 'SELECT * FROM t;' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Database problem not found.');

    // Verify nothing was written to DB
    const finalCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: restrictedDbProblemId });
    expect(finalCount).toBe(initialCount);
  });

  test('@smoke Student from correct college WITHOUT share unlock DENIED', async () => {
    // Use existing student from E2E_TEST_COLLEGE, NO unlock created
    const { user: student, cookie } = await loginRequest('student');
    const initialCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: restrictedDbProblemId });

    const response = await fetch(`${appOrigin}/api/db-submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ problemId: restrictedDbProblemId, query: 'SELECT * FROM t;' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Database problem not found.');

    // Verify nothing was written to DB
    const finalCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: restrictedDbProblemId });
    expect(finalCount).toBe(initialCount);
  });

  test('@smoke Student from correct college WITH share unlock can submit', async () => {
    // Use existing student from E2E_TEST_COLLEGE
    const { user: student, cookie } = await loginRequest('student');
    const initialCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: new mongoose.Types.ObjectId(restrictedDbProblemId) });

    // Create share code unlock for this student
    await seedConnection!.collection('problemunlocks').insertOne({
      userId: new mongoose.Types.ObjectId(student.userId),
      problemId: new mongoose.Types.ObjectId(restrictedDbProblemId),
      shareCode: 'SHARE123',
      createdAt: new Date(),
    });

    const response = await fetch(`${appOrigin}/api/db-submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ problemId: restrictedDbProblemId, query: 'SELECT * FROM t;' }),
    });
    const data = await response.json();
    expect(response.status).toBe(201);
    expect(data.success).toBe(true);

    // Verify submission was written to DB
    const finalCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: new mongoose.Types.ObjectId(restrictedDbProblemId) });
    expect(finalCount).toBe(initialCount + 1);
  });

  test('@smoke Student from WRONG college WITH share unlock DENIED', async () => {
    // Create student from WRONG college (CAMPUS_DEFAULT)
    const passwordHash = await bcrypt.hash(e2ePassword, 12);
    const studentWrongId = new mongoose.Types.ObjectId();
    await seedConnection!.collection('users').insertOne({
      _id: studentWrongId,
      username: 'Student Wrong College',
      profileId: 'tacet@E2E_STUDENT_WRONG_UNLOCK',
      email: 'student-wrong-unlock@example.test',
      phone: '+15550000012',
      role: 'student',
      collegeId: 'CAMPUS_DEFAULT',
      passwordHash,
      emailVerified: true,
      joinedAt: new Date(),
    });
    const loginResponse = await fetch(`${appOrigin}/api/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileId: 'tacet@E2E_STUDENT_WRONG_UNLOCK', password: e2ePassword }),
    });
    expect(loginResponse.status).toBe(200);
    const cookie = loginResponse.headers.get('set-cookie') || '';

    // Create share unlock for this wrong-college student
    await seedConnection!.collection('problemunlocks').insertOne({
      userId: studentWrongId,
      problemId: new mongoose.Types.ObjectId(restrictedDbProblemId),
      shareCode: 'SHARE456',
      createdAt: new Date(),
    });

    const initialCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: restrictedDbProblemId });

    const response = await fetch(`${appOrigin}/api/db-submissions/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ problemId: restrictedDbProblemId, query: 'SELECT * FROM t;' }),
    });
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Database problem not found.');

    // Verify nothing was written to DB
    const finalCount = await seedConnection!.collection('dbsubmissions').countDocuments({ problemId: restrictedDbProblemId });
    expect(finalCount).toBe(initialCount);
  });
});