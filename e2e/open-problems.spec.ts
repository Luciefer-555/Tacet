import { test, expect } from '@playwright/test';
import { appOrigin } from './env';
import { e2eProfiles, e2ePassword, e2eIds } from './support/accounts';
import { resetAndSeedE2eDatabase } from './support/seed';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const OPEN_PROBLEM_ID = e2eIds.openProblem;
const RESTRICTED_PROBLEM_ID = e2eIds.restrictedProblem;

const profileIds = {
  student: e2eProfiles.student,
  hiringManager: e2eProfiles.hiringManager,
  mentor: e2eProfiles.mentor,
} as const;

let seedConnection: mongoose.Connection | undefined;
const seededUsers: Record<string, { userId: string; profileId: string; role: string; username: string }> = {};

test.describe.configure({ retries: 0 });

let unverifiedProfileId: string;

test.beforeAll(async () => {
  const testMongoUri = process.env.E2E_TEST_MONGODB_URI;
  if (!testMongoUri) throw new Error('E2E_TEST_MONGODB_URI not set');
  seedConnection = await mongoose.createConnection(testMongoUri).asPromise();
  await resetAndSeedE2eDatabase(seedConnection);

  for (const [key, profileId] of Object.entries(profileIds)) {
    const user = await seedConnection.collection('users').findOne({ profileId });
    if (!user) throw new Error(`Global setup did not seed the ${key} test user.`);
    seededUsers[key] = {
      userId: user._id.toString(),
      username: user.username,
      profileId: user.profileId,
      role: user.role,
    };
  }

  // Seed unverified student once for all tests
  unverifiedProfileId = 'tacet@E2EUNVERIFIED';
  const unverifiedStudentId = new mongoose.Types.ObjectId();
  await seedConnection!.collection('users').insertOne({
    _id: unverifiedStudentId,
    username: 'Unverified Student',
    profileId: unverifiedProfileId,
    collegeId: 'E2E_TEST_COLLEGE',
    collegeName: 'E2E Test College',
    email: 'unverified-open@university.edu',
    phone: '+15551112222',
    skills: [],
    branch: '',
    year: '',
    avatarUrl: '',
    role: 'student',
    joinedAt: new Date(),
    passwordHash: await bcrypt.hash(e2ePassword, 12),
    emailVerified: false,
    emailVerificationTokenIssuedAt: null,
    loggedOutAt: null,
  });
});

test.afterAll(async () => {
  await seedConnection?.close();
});

// Helper to get session cookie string from a login response
function getCookieString(loginResponse: import('@playwright/test').APIResponse): string {
  const setCookie = loginResponse.headers()['set-cookie'];
  return Array.isArray(setCookie) ? setCookie.join('; ') : (setCookie || '');
}

// Helper to login and return cookie string
async function loginAndGetCookie(page: import('@playwright/test').Page, profileId: string): Promise<string> {
  const loginResponse = await page.context().request.post(`${appOrigin}/api/user/login`, {
    data: { profileId, password: e2ePassword },
    timeout: 10_000,
  });
  expect(loginResponse.status()).toBe(200);
  return getCookieString(loginResponse);
}

// A: Unverified student sees no open problems in list, and workspace access is blocked by email verification
test('A: unverified student sees no open problems in list via API, and workspace access is blocked by email verification', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  // Login as pre-seeded unverified student
  const cookie = await loginAndGetCookie(page, unverifiedProfileId);

  // Call the problems list API with the unverified student's session
  const problemsResponse = await page.context().request.get(`${appOrigin}/api/problems`, {
    headers: { Cookie: cookie },
  });
  expect(problemsResponse.status()).toBe(200);
  const problemsJson = await problemsResponse.json();
  expect(problemsJson.success).toBe(true);
  // Unverified student should NOT see open problems in the list (fail closed)
  const openProblem = problemsJson.problems?.find((p: any) => p.title === 'E2E Open Practice Problem');
  expect(openProblem).toBeUndefined();

  // Try to open the open problem workspace via API - should get email verification error (403)
  const workspaceResponse = await page.context().request.get(`${appOrigin}/api/problems/${OPEN_PROBLEM_ID}`, {
    headers: { Cookie: cookie },
  });
  expect(workspaceResponse.status()).toBe(403);
  const workspaceJson = await workspaceResponse.json();
  expect(workspaceJson.code).toBe('EMAIL_VERIFICATION_REQUIRED');

  await context.close();
});

// B: Unverified student run and submit on open problem are rejected via API
test('B: unverified student run and submit on open problem are rejected via API', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  // Login as pre-seeded unverified student
  const cookie = await loginAndGetCookie(page, unverifiedProfileId);

  // Try to run code on the open problem via API
  const runResponse = await page.context().request.post(`${appOrigin}/api/submissions/run`, {
    data: {
      problemId: OPEN_PROBLEM_ID,
      code: 'print(input()[::-1])',
      language: 'python',
    },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  expect(runResponse.status()).toBe(403);
  const runJson = await runResponse.json();
  expect(runJson.code).toBe('EMAIL_VERIFICATION_REQUIRED');

  // Try to submit code on the open problem via API
  const submitResponse = await page.context().request.post(`${appOrigin}/api/submissions/create`, {
    data: {
      problemId: OPEN_PROBLEM_ID,
      code: 'print(input()[::-1])',
      language: 'python',
    },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  expect(submitResponse.status()).toBe(403);
  const submitJson = await submitResponse.json();
  expect(submitJson.code).toBe('EMAIL_VERIFICATION_REQUIRED');

  await context.close();
});

// C: Verified student sees open problem in list, opens it, and can run code via API
test('@smoke C: verified student sees open problem in list via API, opens it, and can run code', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  // Login as seeded verified student via API
  const cookie = await loginAndGetCookie(page, seededUsers.student.profileId);

  // Call the problems list API
  const problemsResponse = await page.context().request.get(`${appOrigin}/api/problems`, {
    headers: { Cookie: cookie },
  });
  expect(problemsResponse.status()).toBe(200);
  const problemsJson = await problemsResponse.json();
  expect(problemsJson.success).toBe(true);
  const openProblem = problemsJson.problems?.find((p: any) => p.title === 'E2E Open Practice Problem');
  expect(openProblem).toBeDefined();

  // Open the open problem via API
  const workspaceResponse = await page.context().request.get(`${appOrigin}/api/problems/${OPEN_PROBLEM_ID}`, {
    headers: { Cookie: cookie },
  });
  expect(workspaceResponse.status()).toBe(200);
  const workspaceJson = await workspaceResponse.json();
  expect(workspaceJson.success).toBe(true);
  expect(workspaceJson.problem.title).toBe('E2E Open Practice Problem');

  // The fixture is a timed problem, and Run needs a running test session (as the UI starts on open).
  const startResponse = await page.context().request.post(`${appOrigin}/api/test-sessions/start`, {
    data: { problemId: OPEN_PROBLEM_ID },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  expect([200, 201]).toContain(startResponse.status());

  // Try to run code on the open problem via API
  const runResponse = await page.context().request.post(`${appOrigin}/api/submissions/run`, {
    data: {
      problemId: OPEN_PROBLEM_ID,
      code: 'print(input()[::-1])',
      language: 'python',
    },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  expect(runResponse.status()).toBe(200);
  const runJson = await runResponse.json();
  expect(runJson.success).toBe(true);

  await context.close();
});

// D: Student from non-target college cannot open restricted problem via API
test('D: student from non-target college cannot open restricted problem via API', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  // Login as seeded verified student (from E2E_TEST_COLLEGE, not TARGET_COLLEGE_ONLY)
  const cookie = await loginAndGetCookie(page, seededUsers.student.profileId);

  // Try to open the restricted problem by ID via API - should get not-found (404)
  const workspaceResponse = await page.context().request.get(`${appOrigin}/api/problems/${RESTRICTED_PROBLEM_ID}`, {
    headers: { Cookie: cookie },
  });
  expect(workspaceResponse.status()).toBe(404);
  const workspaceJson = await workspaceResponse.json();
  expect(workspaceJson.error).toContain('Problem not found');

  await context.close();
});

// E: Mentor calling the create API with visibility "open" gets a 400
test('E: mentor calling the create API with visibility "open" gets a 400', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  // Login as seeded verified mentor
  const cookie = await loginAndGetCookie(page, seededUsers.mentor.profileId);

  // Try to create a problem with visibility: open via API
  const response = await page.context().request.post(`${appOrigin}/api/problems/create`, {
    data: {
      title: 'Test Open Problem',
      description: 'Should be rejected',
      difficulty: 'Easy',
      problemFormat: 'open_ended',
      visibility: 'open',
    },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });

  expect(response.status()).toBe(400);
  const body = await response.json();
  expect(body.error).toContain('visibility');

  await context.close();
});

// F: test-sessions/start with unverified student + open problem → 404 (access denied)
test('F: test-sessions/start rejects unverified student on open problem with 404', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  const cookie = await loginAndGetCookie(page, unverifiedProfileId);

  const response = await page.context().request.post(`${appOrigin}/api/test-sessions/start`, {
    data: { problemId: OPEN_PROBLEM_ID },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  expect(response.status()).toBe(404);
  const json = await response.json();
  expect(json.error).toContain('Problem not found');

  await context.close();
});

// G: test-sessions/draft with unverified student + open problem → 404 (access denied)
test('G: test-sessions/draft rejects unverified student on open problem with 404', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  const cookie = await loginAndGetCookie(page, unverifiedProfileId);

  const response = await page.context().request.patch(`${appOrigin}/api/test-sessions/draft`, {
    data: { problemId: OPEN_PROBLEM_ID, draftCode: 'print(1)', language: 'python' },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  expect(response.status()).toBe(404);

  await context.close();
});

// H: test-sessions/start with verified student + open problem → passes access check (not 404)
test('H: test-sessions/start allows verified student past access check on open problem', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  const cookie = await loginAndGetCookie(page, seededUsers.student.profileId);

  const response = await page.context().request.post(`${appOrigin}/api/test-sessions/start`, {
    data: { problemId: OPEN_PROBLEM_ID },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  // Access check passes (verified), so not 404. May be 400 for missing timeLimit or 200.
  expect(response.status()).not.toBe(404);

  await context.close();
});

// I: test-sessions/draft with verified student + open problem → passes access check (not 404)
test('I: test-sessions/draft allows verified student past access check on open problem', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  const cookie = await loginAndGetCookie(page, seededUsers.student.profileId);

  const response = await page.context().request.patch(`${appOrigin}/api/test-sessions/draft`, {
    data: { problemId: OPEN_PROBLEM_ID, draftCode: 'print(1)', language: 'python' },
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
  });
  // Access check passes (verified), so not 404. May be 404 for no active session.
  const json = await response.json();
  if (response.status() === 404) {
    expect(json.error).toContain('No active test session found');
  } else {
    expect(response.status()).not.toBe(404);
  }

  await context.close();
});

// J: general problem list for unverified student contains no open problems
test('J: unverified student problem list contains no open problems', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();

  const cookie = await loginAndGetCookie(page, unverifiedProfileId);

  const response = await page.context().request.get(`${appOrigin}/api/problems`, {
    headers: { Cookie: cookie },
  });
  expect(response.status()).toBe(200);
  const json = await response.json();
  expect(json.success).toBe(true);
  const openProblem = json.problems?.find((p: any) => p.id === OPEN_PROBLEM_ID || p.title === 'E2E Open Practice Problem');
  expect(openProblem).toBeUndefined();

  await context.close();
});