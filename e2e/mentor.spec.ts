import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import { request, type APIRequestContext, type APIResponse, type Locator, type Page } from '@playwright/test';
import { appOrigin } from './env';
import { e2eIds, e2ePassword, e2eProfiles } from './support/accounts';
import { expect, shot, test, writeFindings } from './support/fixtures';
import { resetAndSeedE2eDatabase } from './support/seed';

const testMongoUriEnv = 'E2E_TEST_MONGODB_URI';
let testConnection: Connection | undefined;
let mentorEmail = '';
let mentorProfileId = '';
let activeMentorProfileId: string = e2eProfiles.mentor;

async function captureApiFailure(response: APIResponse, label: string): Promise<void> {
  if (response.status() < 400) return;
  const body = await response.text().catch(() => '<response body unavailable>');
  console.error(`[mentor API] ${label} -> HTTP ${response.status()}: ${body}`);
  await test.info().attach(`mentor-${response.status()}-${label.replace(/[^a-z0-9]+/gi, '-').slice(0, 70)}.txt`, {
    body: Buffer.from(body),
    contentType: response.headers()['content-type'] ?? 'text/plain',
  });
}

async function api(
  context: APIRequestContext,
  method: string,
  route: string,
  data?: unknown,
): Promise<APIResponse> {
  const response = await context.fetch(new URL(route, appOrigin).toString(), {
    method,
    ...(data === undefined ? {} : { data }),
  });
  await captureApiFailure(response, `${method} ${route}`);
  return response;
}

async function action(page: Page, name: string, run: () => Promise<unknown>): Promise<void> {
  await run();
  await shot(page, 'mentor', name);
}

/** Fills one test row of the posting form. */
async function fillTest(form: Locator, number: number, input: string, expectedOutput: string): Promise<void> {
  const row = form.getByRole('group', { name: `Test ${number}`, exact: true });
  await row.getByLabel('Input').fill(input);
  await row.getByLabel('Expected output').fill(expectedOutput);
}

/** Goes from step 1 to the review step, with the defaults of step 2. */
async function goToReview(form: Locator): Promise<void> {
  await form.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(form.getByRole('heading', { name: 'Step 2: Who and when', exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(form.getByRole('heading', { name: 'Step 3: Review', exact: true })).toBeVisible();
}

// Publishing a coding challenge needs a verified reference solution. The e2e code
// runner prints 3 for every program, so every expected output in these tests is 3.
async function verifyReferenceSolution(form: Locator): Promise<void> {
  const verifier = form.getByRole('region', { name: 'Your solution' });
  await verifier.getByLabel('Solution code').fill('a, b = map(int, input().split())\nprint(a + b)');
  await verifier.getByRole('button', { name: 'Check my solution', exact: true }).click();
  await expect(verifier.getByRole('status')).toHaveText('It passes every test.');
}

async function finishDashboardSplash(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'skip', exact: true })).toBeVisible();
  await action(page, 'dashboard-splash-skipped', () => page.getByRole('button', { name: 'skip', exact: true }).click());
  // A mentor always has Problem Statements (PILOT_MODE hides Dashboard); a company has only Dashboard.
  await expect(page.locator('header nav').getByRole('button', { name: /^(Problem Statements|Dashboard)$/ }).first()).toBeVisible();
}

// Softly records an unexpected UI/API failure and continues into later journey steps.
async function keepGoing<T>(page: Page, name: string, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await test.step(name, run);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    test.info().annotations.push({ type: 'app-bug-or-flow-failure', description: `${name}: ${detail}` });
    console.error(`[mentor journey] ${name} failed; continuing: ${detail}`);
    try {
      await shot(page, 'mentor', `${name}-failed`);
    } catch (screenshotError) {
      console.error(`[mentor journey] Could not screenshot failed step "${name}": ${screenshotError instanceof Error ? screenshotError.message : String(screenshotError)}`);
    }
    expect.soft(detail, `${name} should complete; see the attached step failure`).toBe('No failure');
    return undefined;
  }
}

async function loginThroughForm(page: Page, profileId: string, role = 'mentor'): Promise<void> {
  await page.goto('/login');
  await shot(page, 'mentor', 'login-page-arrival');
  await action(page, 'login-profile-id-filled', () => page.locator('#profileId').fill(profileId));
  await action(page, 'login-password-filled', () => page.locator('#password').fill(e2ePassword));
  const loginResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/login') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  const loginResponse = await loginResponsePromise;
  expect(loginResponse.status()).toBe(200);
  await shot(page, 'mentor', 'login-submit-clicked');

  const meResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/me') && response.request().method() === 'GET',
  );
  const [meResponse, meBody] = await Promise.all([
    meResponsePromise,
    page.evaluate(async () => {
      const response = await fetch('/api/user/me', { credentials: 'include', cache: 'no-store' });
      return response.json();
    }),
  ]);
  expect(meResponse.status()).toBe(200);
  expect(meBody.user.role).toBe(role);
  await finishDashboardSplash(page);
  await shot(page, 'mentor', 'dashboard-arrival');
}

async function loginApi(profileId: string): Promise<APIRequestContext> {
  const context = await request.newContext({ baseURL: appOrigin });
  const response = await api(context, 'POST', '/api/user/login', { profileId, password: e2ePassword });
  expect(response.status()).toBe(200);
  const me = await api(context, 'GET', '/api/user/me');
  expect(me.status()).toBe(200);
  return context;
}

test.describe('mentor journeys', () => {
  test.use({ journeyRole: 'mentor' });

  test.beforeAll(async () => {
    const testMongoUri = process.env[testMongoUriEnv];
    if (!testMongoUri) throw new Error('Global setup did not provide the isolated E2E MongoDB URI.');
    const databaseName = decodeURIComponent(new URL(testMongoUri).pathname.replace(/^\//, ''));
    if (!/test/i.test(databaseName)) throw new Error(`Refusing non-test database name: ${databaseName}`);
    testConnection = await mongoose.createConnection(testMongoUri).asPromise();
    await resetAndSeedE2eDatabase(testConnection);
  });

  test.afterAll(async () => {
    await testConnection?.close();
    await writeFindings('mentor');
  });

  test('mentor signs up pending, is blocked, then logs in after admin approval', async ({ page, browser }) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
    mentorEmail = `mentor-journey-${suffix}@example.test`;

    await keepGoing(page, 'mentor signup UI and pending state', async () => {
      await page.goto('/signup');
      await shot(page, 'mentor', 'signup-arrival');
      await action(page, 'mentor-role-selected', () => page.getByRole('button', { name: /^Mentor\b/ }).click());
      await action(page, 'signup-name-filled', () => page.locator('#fullName').fill(`Mentor Journey ${suffix}`));
      await action(page, 'signup-email-filled', () => page.locator('#email').fill(mentorEmail));
      await action(page, 'signup-phone-filled', () => page.locator('#phone').fill(`+1 555 222-${Math.floor(1000 + Math.random() * 9000)}`));
      await action(page, 'signup-dob-filled', () => page.locator('#dateOfBirth').fill('2000-01-01'));
      await action(page, 'signup-password-filled', () => page.locator('#password').fill(e2ePassword));
      await action(page, 'signup-confirm-password-filled', () => page.locator('#confirmPassword').fill(e2ePassword));
      await action(page, 'signup-college-id-filled', () => page.locator('#collegeId').fill('E2E_TEST_COLLEGE'));
      await action(page, 'signup-college-name-filled', () => page.locator('#collegeName').fill('E2E Test College'));

      const registration = page.waitForResponse((response) =>
        response.url().endsWith('/api/user/register') && response.request().method() === 'POST',
      );
      await action(page, 'signup-submit-clicked', () => page.getByRole('button', { name: 'Create Account', exact: true }).click());
      const response = await registration;
      expect(response.status()).toBe(200);
      expect(await response.text()).not.toMatch(/tacet@/);
      await expect(page.getByRole('heading', { name: 'Check your email', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'signup-check-your-email');

      // The Profile ID is in the email. No email leaves a test, so it is read from the test database.
      const users = testConnection!.collection('users');
      await expect.poll(async () => (await users.findOne({ email: mentorEmail }))?.profileId).toMatch(/^tacet@[A-Z]{3}\d{3}$/);
      mentorProfileId = (await users.findOne({ email: mentorEmail }))!.profileId as string;
      const login = await api(page.context().request, 'POST', '/api/user/login', { profileId: mentorProfileId, password: e2ePassword });
      expect(login.status()).toBe(200);
      const registrationMe = await api(page.context().request, 'GET', '/api/user/me');
      expect(registrationMe.status()).toBe(200);
      const registeredUser = (await registrationMe.json()).user;
      expect(registeredUser.role).toBe('mentor');
      expect(registeredUser.mentorApprovalStatus).toBe('pending');

      await action(page, 'home-opened', () => page.goto('/'));
      await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'pending-approval-screen');
      await action(page, 'pending-signup-page-reloaded', () => page.reload());
      await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'pending-signup-reload-awaiting-approval');
    });

    if (mentorProfileId) {
      await keepGoing(page, 'pending mentor is blocked from creating challenges', async () => {
        const login = await api(page.context().request, 'POST', '/api/user/login', {
          profileId: mentorProfileId,
          password: e2ePassword,
        });
        expect(login.status()).toBe(200);
        await action(page, 'pending-mentor-session-page-reloaded', () => page.reload());
        await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
        await shot(page, 'mentor', 'pending-mentor-session-awaiting-approval');
        const response = await api(page.context().request, 'POST', '/api/problems/create', {
          title: 'Blocked pending mentor challenge',
          description: 'A pending mentor must not publish before approval.',
          difficulty: 'Easy',
        });
        expect(response.status()).toBe(403);
        const body = await response.json();
        expect(body.code).toBe('MENTOR_APPROVAL_PENDING');
        await shot(page, 'mentor', 'pending-challenge-create-denied');
        await expect(page.getByRole('button', { name: 'Problem Statements', exact: true })).toHaveCount(0);
      });

      const adminContext = await browser.newContext({ baseURL: appOrigin });
      try {
        await keepGoing(page, 'admin approves the pending mentor on the approvals page', async () => {
          expect((await api(adminContext.request, 'POST', '/api/user/login', {
            profileId: e2eProfiles.admin,
            password: e2ePassword,
          })).status()).toBe(200);
          const adminPage = await adminContext.newPage();
          await adminPage.goto('/admin');
          await expect(adminPage.getByRole('heading', { name: 'Approvals', exact: true })).toBeVisible();
          const row = adminPage.getByTestId('pending-mentor').filter({ hasText: mentorEmail });
          await expect(row).toHaveCount(1);
          await shot(adminPage, 'mentor', 'admin-approvals-queue');

          const approval = adminPage.waitForResponse((response) =>
            response.url().includes('/api/admin/mentors/') && response.request().method() === 'PATCH',
          );
          await row.getByRole('button', { name: 'Approve', exact: true }).click();
          const approvalResponse = await approval;
          expect(approvalResponse.status()).toBe(200);
          const approvalBody = await approvalResponse.json();
          expect(approvalBody.mentor.mentorApprovalStatus).toBe('approved');
          expect(approvalBody.changed).toBe(true);
          await expect(adminPage.getByRole('status')).toContainText('Approved');
          await expect(row).toHaveCount(0);
          await shot(adminPage, 'mentor', 'admin-approved-mentor-on-page');

          // The email sender is a stub. Treat this in-memory test account as verified so
          // the same approved mentor can exercise posting routes that require verification.
          await testConnection!.collection('users').updateOne(
            { email: mentorEmail },
            { $set: { emailVerified: true } },
          );
          activeMentorProfileId = mentorProfileId;
          await shot(page, 'mentor', 'admin-approved-mentor');
        });
      } finally {
        await adminContext.close();
      }
    }

    await keepGoing(page, 'approved mentor logs in and reaches dashboard', async () => {
      const logout = await api(page.context().request, 'POST', '/api/user/logout');
      expect(logout.status()).toBe(200);
      await loginThroughForm(page, activeMentorProfileId);
      await shot(page, 'mentor', 'approved-mentor-dashboard');
    });
  });

  test('mentor posts coding and database problems, views submissions, stats, and scoped auto-promote', async ({ page }) => {
    await loginThroughForm(page, activeMentorProfileId);
    let codingProblemId = '';

    await keepGoing(page, 'mentor posts a coding challenge', async () => {
      await action(page, 'problem-statements-opened', () => page.getByRole('button', { name: 'Problem Statements', exact: true }).click());
      await expect(page.getByRole('button', { name: /Add Challenge/ })).toBeVisible();
      await shot(page, 'mentor', 'challenges-page-arrival');
      await action(page, 'coding-challenge-form-opened', () => page.getByRole('button', { name: /Add Challenge/ }).click());

      const form = page.locator('form').last();
      const codingTitle = `E2E Mentor Coding ${randomUUID().slice(0, 6)}`;
      await action(page, 'coding-title-filled', () => form.getByLabel('Title', { exact: true }).fill(codingTitle));
      await action(page, 'coding-description-filled', () => form.getByLabel('Description', { exact: true }).fill('Read five integers and print their sum.'));
      await fillTest(form, 1, '1 1 1 0 0', '3');

      // A new solution or a changed test has to be checked before going on.
      await form.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(form.getByRole('alert')).toContainText('Check your own solution');
      await verifyReferenceSolution(form);
      await goToReview(form);
      await expect(form.getByRole('list', { name: 'Summary' })).toContainText('Students write Python, we run your 1 test, AI ranks the results.');
      const studentPreview = form.getByRole('region', { name: 'Student preview' });
      await expect(studentPreview.getByRole('heading', { name: codingTitle, exact: true })).toBeVisible();
      await expect(studentPreview.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
      await shot(page, 'mentor', 'posting-form-review');

      const responsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/problems/create') && response.request().method() === 'POST',
      );
      await action(page, 'coding-challenge-publish-clicked', () => form.getByRole('button', { name: 'Publish Challenge', exact: true }).click());
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      const body = await response.json();
      if (typeof body.problem?._id !== 'string' || !body.problem._id) {
        throw new Error('Coding problem response did not include problem._id.');
      }
      codingProblemId = body.problem._id;
      await expect(page.getByText('Challenge Created & Published!', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-challenge-published');

      await action(page, 'coding-challenge-submissions-opened', () => page.getByRole('button', { name: 'Inspect Submissions Now', exact: true }).click());
      await expect(page.getByText('0 submission(s)', { exact: true })).toBeVisible();
      await expect(page.getByText('No submissions yet.', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-submissions-empty-state');

      const studentB = await loginApi(e2eProfiles.studentB);
      try {
        const shareResponse = await api(page.context().request, 'GET', `/api/problems/${codingProblemId}/share`);
        expect(shareResponse.status()).toBe(200);
        const shareInfo = await shareResponse.json();
        const unlock = await api(studentB, 'GET', `/api/challenges/${shareInfo.shareCode}`);
        expect(unlock.status()).toBe(200);
        const submission = await api(studentB, 'POST', '/api/submissions/create', {
          problemId: codingProblemId,
          code: 'print(sum(map(int, input().split())))',
          language: 'python',
        });
        expect(submission.status()).toBe(201);
        expect((await submission.json()).success).toBe(true);
        await shot(page, 'mentor', 'student-submission-created');
      } finally {
        await studentB.dispose();
      }
      await action(page, 'challenge-list-refreshed', () => page.getByRole('button', { name: 'Refresh', exact: true }).click());
      await expect(page.getByText('1 submission(s)', { exact: true })).toBeVisible();
      await expect(page.getByText('E2E student B', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-submission-visible');

      await page.getByRole('button', { name: 'Details', exact: true }).click();
      await expect(page.getByRole('button', { name: /^Attempt 1 · \d+% · best$/ })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Test results for attempt 1' }).getByText(/^(Passed|Wrong answer|Failed)$/).first()).toBeVisible();
      await expect(page.getByLabel('Code for attempt 1')).toContainText('print(sum(map(int, input().split())))');
      await testConnection!.collection('submissions').updateOne(
        { problemId: new mongoose.Types.ObjectId(codingProblemId) },
        { $set: { rankStale: true } },
      );
      await action(page, 'challenge-list-refreshed-after-stale', () => page.getByRole('button', { name: 'Refresh', exact: true }).click());
      await expect(page.getByText(/^Re-rank needed: 1 student/)).toBeVisible();
      await shot(page, 'mentor', 'coding-submission-details-and-rerank');

      // Make the fixture rankable (it fails the UI-authored test case), then rank in the background.
      await testConnection!.collection('submissions').updateOne(
        { problemId: new mongoose.Types.ObjectId(codingProblemId) },
        { $set: { correctnessScore: 0.5, status: 'submitted' } },
      );
      await page.getByRole('button', { name: 'Refresh', exact: true }).click();
      const rankStart = page.waitForResponse((response) => response.url().endsWith(`/api/submissions/rank/${codingProblemId}`) && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Rank submissions', exact: true }).click();
      expect((await rankStart).status()).toBe(202);
      await expect(page.getByRole('button', { name: 'Ranking in background…', exact: true })).toBeVisible();
      await expect(page.getByText('Ranked 1 submission(s). Scores updated.', { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('#1', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-submission-ranked-in-background');

      const codingProblemCard = page.getByTestId('mentor-problem-card').filter({
        has: page.getByRole('heading', { level: 3, name: codingTitle, exact: true }),
      });
      await expect(codingProblemCard).toHaveCount(1);
      const shareResponsePromise = page.waitForResponse((response) => response.url().endsWith(`/api/problems/${codingProblemId}/share`) && response.request().method() === 'GET');
      await codingProblemCard.getByRole('button', { name: 'Share Link', exact: true }).click();
      const shareResponse = await shareResponsePromise;
      expect(shareResponse.status()).toBe(200);
      const shareBody = await shareResponse.json();
      expect(shareBody.shareCode).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
      await expect(page.getByText(shareBody.shareCode, { exact: true })).toBeVisible();
      const fullShareUrl = `${appOrigin}/challenge/${shareBody.shareCode}`;
      await expect(page.locator('img[alt="QR code for challenge share link"]')).toHaveAttribute('data-share-url', fullShareUrl);
      await page.getByRole('button', { name: 'Copy code', exact: true }).click();
      const revokeResponsePromise = page.waitForResponse((response) => response.url().endsWith(`/api/problems/${codingProblemId}/share`) && response.request().method() === 'PATCH');
      await page.getByRole('button', { name: 'Revoke', exact: true }).click();
      const revokeDialog = page.getByRole('dialog');
      await expect(revokeDialog).toBeVisible();
      await expect(revokeDialog).toContainText('The code will stop working. Students who already opened the problem with this code will lose access.');
      await revokeDialog.getByRole('button', { name: 'Revoke link', exact: true }).click();
      const revokeResponse = await revokeResponsePromise;
      expect(revokeResponse.status()).toBe(200);
      await expect(revokeDialog).toBeHidden();
      await codingProblemCard.getByRole('button', { name: 'Close Link', exact: true }).click();
      await expect(codingProblemCard.getByRole('button', { name: 'Share Link', exact: true })).toBeVisible();
      await expect(revokeDialog).toBeHidden();
      const studentBForRevocation = await loginApi(e2eProfiles.studentB);
      try {
        const unavailable = await api(studentBForRevocation, 'GET', `/api/challenges/${shareBody.shareCode}`);
        expect(unavailable.status()).toBe(404);
        expect(await unavailable.json()).toEqual({ success: false, error: 'Challenge not found.' });
      } finally { await studentBForRevocation.dispose(); }
      const browser = page.context().browser();
      if (!browser) throw new Error('The student revocation check requires an isolated browser context.');
      const studentContext = await browser.newContext();
      try {
        const studentPage = await studentContext.newPage();
        await studentPage.goto(new URL('/login', appOrigin).toString());
        await studentPage.locator('#profileId').fill(e2eProfiles.studentB);
        await studentPage.locator('#password').fill(e2ePassword);
        const studentLogin = studentPage.waitForResponse((response) => response.url().endsWith('/api/user/login') && response.request().method() === 'POST');
        await studentPage.getByRole('button', { name: 'Log In', exact: true }).click();
        expect((await studentLogin).status()).toBe(200);
        const studentMe = await studentContext.request.get(`${appOrigin}/api/user/me`);
        expect(studentMe.status()).toBe(200);
        await expect(studentPage.getByRole('button', { name: 'skip', exact: true })).toBeVisible();
        await studentPage.getByRole('button', { name: 'skip', exact: true }).click();
        await studentPage.goto(new URL(`/challenge/${shareBody.shareCode}`, appOrigin).toString());
        await expect(studentPage.getByRole('heading', { name: 'Challenge unavailable', exact: true })).toBeVisible();
        await expect(studentPage.getByText('This code is invalid, expired, or not available to you. Ask your mentor for a new link.', { exact: true })).toBeVisible();
      } finally {
        await studentContext.close();
      }
    });

    await keepGoing(page, 'mentor previews and posts a database challenge', async () => {
      await action(page, 'database-challenge-form-reopened', () => page.getByRole('button', { name: '+ Add Challenge', exact: true }).click());
      const form = page.locator('form').last();
      const databaseTitle = `E2E Mentor SQL ${randomUUID().slice(0, 6)}`;
      await action(page, 'database-title-filled', () => form.getByLabel('Title', { exact: true }).fill(databaseTitle));
      await expect(form.getByRole('radio', { name: /^SQL query/ }), 'the title suggests the template').toBeChecked();
      await action(page, 'database-description-filled', () => form.getByLabel('Description', { exact: true }).fill('Return the engineering users from the sample class dataset.'));
      await action(page, 'database-csv-preview-loaded', () => page.locator('input[type="file"]').setInputFiles({
        name: 'users.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('id,name,role\n1,Alice,engineer\n2,Bob,manager'),
      }));
      await expect(page.getByText('Alice', { exact: true })).toBeVisible();
      await expect(form.getByPlaceholder(/CREATE TABLE users/)).toBeVisible();
      await shot(page, 'mentor', 'database-schema-and-row-preview');
      await form.getByLabel('The query that gives the right answer').fill("SELECT id, name FROM users WHERE role = 'engineer'");
      await goToReview(form);
      await expect(form.getByRole('region', { name: 'Student preview' }), 'the answer query is not shown to students').not.toContainText('SELECT id, name');

      const responsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/db-problems/create') && response.request().method() === 'POST',
      );
      await action(page, 'database-challenge-publish-clicked', () => form.getByRole('button', { name: 'Publish Challenge', exact: true }).click());
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      expect((await response.json()).success).toBe(true);
      await expect(page.getByText('Challenge Created & Published!', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'database-challenge-published');
    });

    await keepGoing(page, 'mentor dashboard statistics and problem scope checks', async () => {
      const stats = await api(page.context().request, 'GET', '/api/stats/mentor');
      expect(stats.status()).toBe(200);
      expect((await stats.json()).success).toBe(true);
      await action(page, 'mentor-dashboard-opened', () => page.getByRole('button', { name: 'Dashboard', exact: true }).click());
      await expect(page.getByRole('heading', { name: 'Cohort Performance', exact: true })).toBeVisible();
      await expect(page.getByText('Curriculum Focus', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'mentor-stats-dashboard');

      if (activeMentorProfileId !== e2eProfiles.mentor) {
        const otherMentorProblem = await api(page.context().request, 'GET', `/api/problems/${e2eIds.mentorProblem}`);
        expect(otherMentorProblem.status()).toBe(404);
        await shot(page, 'mentor', 'another-mentors-problem-404');
      } else {
        test.info().annotations.push({
          type: 'skipped-scope-check',
          description: 'The signup-created mentor was unavailable, so the seeded mentor has no second mentor-owned fixture problem to use for the 404 probe.',
        });
      }

      const scoped = await api(page.context().request, 'POST', '/api/test-sessions/auto-promote', { problemId: codingProblemId });
      expect(scoped.status()).toBe(200);
      expect((await scoped.json()).success).toBe(true);
      await shot(page, 'mentor', 'filtered-auto-promote-result');

      const unfiltered = await api(page.context().request, 'POST', '/api/test-sessions/auto-promote', {});
      expect(unfiltered.status()).toBe(400);
      expect((await unfiltered.json()).error).toBe('A valid problemId filter is required.');
      await shot(page, 'mentor', 'unfiltered-auto-promote-rejected');
    });
  });

  test('@smoke pilot flow: mentor shares a challenge, student solves it from the link, mentor ranks it', async ({ page }) => {
    // 1. Mentor creates a restricted coding challenge with a sample and a hidden test.
    await loginThroughForm(page, activeMentorProfileId);
    await page.getByRole('button', { name: 'Problem Statements', exact: true }).click();
    await page.getByRole('button', { name: /Add Challenge/ }).click();
    const form = page.locator('form').last();
    const title = 'E2E Pilot Flow ' + randomUUID().slice(0, 6);
    await form.getByLabel('Title', { exact: true }).fill(title);
    await form.getByLabel('Description', { exact: true }).fill('Read two integers and print their sum.');
    // The e2e code runner prints 3 for every program, so both cases expect 3.
    await fillTest(form, 1, '1 2', '3');
    await fillTest(form, 2, '2 1', '3');
    await expect(form.getByRole('group', { name: 'Test 2', exact: true }).getByRole('checkbox'), 'the second test starts hidden').toBeChecked();
    await verifyReferenceSolution(form);
    await goToReview(form);
    await expect(form.getByRole('region', { name: 'Student preview' })).toContainText('1 2');
    await expect(form.getByRole('region', { name: 'Student preview' }), 'a hidden test is not in the preview').not.toContainText('2 1');
    const created = page.waitForResponse((response) => response.url().endsWith('/api/problems/create') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Publish Challenge', exact: true }).click();
    const createdResponse = await created;
    expect(createdResponse.status()).toBe(201);
    const problemId = (await createdResponse.json()).problem._id as string;
    await expect(page.getByText('Challenge Created & Published!', { exact: true })).toBeVisible();

    // 2. Mentor gets the share link.
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const card = page.getByTestId('mentor-problem-card').filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });
    const shareResponse = page.waitForResponse((response) => response.url().endsWith('/api/problems/' + problemId + '/share') && response.request().method() === 'GET');
    await card.getByRole('button', { name: 'Share Link', exact: true }).click();
    const share = await (await shareResponse).json();
    expect(share.url).toBe('/challenge/' + share.shareCode);
    await shot(page, 'mentor', 'pilot-share-link');

    // 3. A student opens the link in their own browser, runs the sample, and submits.
    const browser = page.context().browser();
    if (!browser) throw new Error('The pilot flow needs a separate student browser context.');
    const studentContext = await browser.newContext();
    try {
      const studentPage = await studentContext.newPage();
      await studentPage.goto(new URL(share.url, appOrigin).toString());
      await expect(studentPage).toHaveURL(/\/login\?returnTo=/);
      await studentPage.locator('#profileId').fill(e2eProfiles.student);
      await studentPage.locator('#password').fill(e2ePassword);
      await studentPage.getByRole('button', { name: 'Log In', exact: true }).click();
      await expect(studentPage).toHaveURL(new RegExp('/challenge/' + share.shareCode));
      await expect(studentPage.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(studentPage.getByText('2 1')).toHaveCount(0); // the hidden case never reaches the student
      await studentPage.locator('.cm-content[contenteditable="true"]').first().fill('a, b = map(int, input().split())\nprint(a + b)');
      const run = studentPage.waitForResponse((response) => response.url().endsWith('/api/submissions/run') && response.request().method() === 'POST');
      await studentPage.getByRole('button', { name: 'Run', exact: true }).first().click();
      const runBody = await (await run).json();
      expect(runBody.results).toHaveLength(1); // Run uses the sample case only
      await expect(studentPage.getByText('Passed', { exact: true }).first()).toBeVisible();
      const submit = studentPage.waitForResponse((response) => response.url().endsWith('/api/submissions/create') && response.request().method() === 'POST');
      await studentPage.getByRole('button', { name: 'Submit', exact: true }).first().click();
      const submitResponse = await submit;
      expect(submitResponse.status()).toBe(201);
      const submitBody = await submitResponse.json();
      expect(submitBody.totalCases).toBe(2); // Submit grades the hidden case too
      expect(JSON.stringify(submitBody)).not.toContain('2 1');
      await expect(studentPage.getByText(/^Submission received\./)).toBeVisible();
      await shot(studentPage, 'mentor', 'pilot-student-submitted');
    } finally {
      await studentContext.close();
    }

    // 4. Mentor ranks and sees the ranked list with the per-test breakdown.
    await card.getByRole('button', { name: /Inspect Submissions/ }).click();
    await expect(page.getByText('1 submission(s)', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Rank submissions', exact: true }).click();
    await expect(page.getByText('Ranked 1 submission(s). Scores updated.', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('#1', { exact: true })).toBeVisible();
    await expect(page.getByText('E2E student', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Attempt 1 · 100% · best', exact: true })).toBeVisible();
    const results = page.getByRole('table', { name: 'Test results for attempt 1' });
    await expect(results.getByText('Sample', { exact: true })).toBeVisible();
    await expect(results.getByText('Hidden', { exact: true })).toBeVisible();
    await expect(results.getByText('Passed', { exact: true })).toHaveCount(2);
    await expect(page.getByRole('region', { name: 'Integrity note' })).toContainText('It does not change the rank or the score');
    await shot(page, 'mentor', 'pilot-ranked-list-with-breakdown');
  });

  test('a company posts to everyone or to the colleges it chooses', async ({ page }) => {
    assert.ok(testConnection);
    await loginThroughForm(page, e2eProfiles.hiringManager, 'hiring_manager');
    await page.getByRole('button', { name: 'Create challenge', exact: true }).click();
    const form = page.locator('form').last();
    const publish = async (route: string) => {
      const created = page.waitForResponse((response) => response.url().endsWith(route) && response.request().method() === 'POST');
      await form.getByRole('button', { name: 'Publish Problem', exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(page.getByText('Problem Created & Published!', { exact: true })).toBeVisible();
    };

    // MongoDB, open to all: no college is named, and students open it with the link.
    const mongoTitle = 'E2E Company MongoDB ' + randomUUID().slice(0, 6);
    await form.getByLabel('Title', { exact: true }).fill(mongoTitle);
    await expect(form.getByRole('radio', { name: /^MongoDB query/ })).toBeChecked();
    await form.getByLabel('Description', { exact: true }).fill('Find the engineers.');
    await form.getByLabel('The data students query').fill('[{"_id": 1, "role": "engineer"}, {"_id": 2, "role": "manager"}]');
    await form.getByLabel('The query that gives the right answer').fill('{"role": "engineer"}');
    await goToReview(form);
    await expect(form.getByRole('list', { name: 'Summary' })).toContainText('Any student with your link can take part.');
    await publish('/api/db-problems/create');
    const mongoProblem = await testConnection.collection('dbproblems').findOne({ title: mongoTitle });
    assert.ok(mongoProblem);
    expect(mongoProblem.collegeIds ?? []).toEqual([]);
    // Nobody touched the closing date, so it is two weeks away.
    expect(Math.abs((mongoProblem.closesAt.getTime() - Date.now()) / 86_400_000 - 14)).toBeLessThan(0.1);
    const mongoCard = page.getByTestId('mentor-problem-card').filter({ hasText: mongoTitle });
    await mongoCard.getByRole('button', { name: 'Share Link', exact: true }).click();
    await expect(mongoCard.locator('code').filter({ hasText: /^[A-Z2-9]{8}$/ })).toBeVisible();
    await shot(page, 'mentor', 'company-database-share-link');
    await page.getByRole('button', { name: '+ Post Another Problem', exact: true }).click();

    // Coding, for one college.
    const codingTitle = 'E2E Company Coding ' + randomUUID().slice(0, 6);
    await form.getByLabel('Title', { exact: true }).fill(codingTitle);
    await form.getByLabel('Description', { exact: true }).fill('Print the sum.');
    await fillTest(form, 1, '1 2', '3');
    await verifyReferenceSolution(form);
    await form.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(form.getByLabel('Closes', { exact: true })).not.toHaveValue('');
    await form.getByRole('button', { name: 'No closing date', exact: true }).click();
    await expect(form.getByLabel('Closes', { exact: true })).toHaveValue('');
    await form.getByLabel('Only the colleges I choose').check();
    await form.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(form.getByRole('alert')).toContainText('Choose at least one college');
    await form.getByRole('group', { name: 'Colleges' }).getByRole('checkbox').first().check();
    await shot(page, 'mentor', 'posting-form-who-and-when');
    await form.getByRole('button', { name: 'Next', exact: true }).click();
    await publish('/api/problems/create');
    const codingProblem = await testConnection.collection('problems').findOne({ title: codingTitle });
    assert.ok(codingProblem);
    expect(codingProblem.collegeIds).toHaveLength(1);
    expect(codingProblem.closesAt ?? null).toBeNull();
    expect(codingProblem.templateKind).toBe('algorithm');
    expect(codingProblem.aiRound).toEqual({ enabled: false });
  });

  test('a company runs everything from its dashboard and does not learn who a candidate is', async ({ page, browser }) => {
    assert.ok(testConnection);
    const db = testConnection;
    const title = 'E2E Company Dashboard Challenge';
    const problemId = new mongoose.Types.ObjectId();
    const owner = await db.collection('users').findOne({ profileId: e2eProfiles.hiringManager });
    const now = new Date();
    await db.collection('problems').insertOne({
      _id: problemId, title, description: 'Print the input.', difficulty: 'Easy', status: 'open', visibility: 'restricted',
      companyId: 'COMP_E2E_TEST', collegeIds: ['E2E_TEST_COLLEGE'], problemType: 'company', problemFormat: 'coding', gradingMode: 'stdin_stdout',
      language: 'python', enabledLanguages: ['python'], testCases: [{ input: 'a', expectedOutput: 'a', hidden: false }],
      postedBy: owner!._id, postedByRole: 'hiring_manager', requiredSkills: [], variants: [], createdAt: now,
    });
    // One explanation the checker rated, and one it could not rate: a company sees both states.
    const words = { rated: 'It prints the first line it reads.', unrated: 'I just did it the usual way.' };
    for (const [profileId, code, explanation, level, score] of [
      [e2eProfiles.student, 'print(input())', words.rated, 'good', 90],
      [e2eProfiles.studentB, 'x = input()\nprint(x)', words.unrated, null, 70],
    ] as const) {
      const student = await db.collection('users').findOne({ profileId });
      const submissionId = new mongoose.Types.ObjectId();
      await db.collection('submissions').insertOne({
        _id: submissionId, problemId, studentId: student!._id, code, language: 'python', status: 'scored', rankingStatus: 'ranked',
        testResults: [{ input: 'a', expectedOutput: 'a', actualOutput: 'a', passed: true, hidden: false, verdict: 'passed' }],
        correctnessScore: 1, correctnessTier: 3, correctnessGatePassed: true, aiScore: score, submittedAt: now, createdAt: now, updatedAt: now,
      });
      await db.collection('explainsessions').insertOne({
        problemId, studentId: student!._id, submissionId, codeHash: createHash('sha256').update(code).digest('hex'), explanation, explainedAt: now,
        questions: [], answers: [], answeredAt: null, previous: [],
        note: { rating: { level, reasons: ['Seeded for this test.'] }, checks: [], injection: [], dropped: [], flags: [] },
      });
    }

    await loginThroughForm(page, e2eProfiles.hiringManager, 'hiring_manager');
    await expect(page.getByRole('heading', { name: 'Company Dashboard', exact: true })).toBeVisible();
    await expect(page.locator('header nav').getByRole('button')).toHaveText(['Dashboard']);

    // The profile: a file that is not a picture is refused in words, then a real PNG is shown.
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
    const profile = page.getByRole('form', { name: 'Company profile' });
    await profile.getByLabel('Company name').fill('Acme Robotics');
    await profile.getByLabel('What we do').fill('We build robots.');
    await profile.getByLabel('Logo', { exact: true }).setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await expect(profile.getByRole('alert')).toHaveText('The logo must be a PNG or JPEG picture.');
    await profile.getByLabel('Logo', { exact: true }).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await shot(page, 'mentor', 'company-profile-editor');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('The new name “Acme Robotics” is waiting for approval.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Acme Robotics', exact: true })).toHaveCount(0);
    const logo = page.locator('img[src^="/api/company/images/"]');
    await expect(logo).toHaveCount(1);
    expect(await logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(1);

    // Its challenges, with state and counts, and the note on each submission.
    const card = page.getByTestId('mentor-problem-card').filter({ hasText: title });
    await expect(card).toContainText('Open');
    await expect(card).toContainText('2 Submission(s)');
    await shot(page, 'mentor', 'company-dashboard');
    await card.getByRole('button', { name: /Inspect Submissions/ }).click();
    await expect(page.getByText('2 submission(s)', { exact: true })).toBeVisible();
    const note = page.getByRole('region', { name: 'Explanation note' });
    for (const [index, rating, explanation] of [[0, 'good', words.rated], [1, 'not rated', words.unrated]] as const) {
      await page.getByRole('button', { name: 'Details', exact: true }).nth(index).click();
      await expect(note).toContainText(`Explanation rating (advisory): ${rating}`);
      await expect(note).toContainText(explanation);
      await expect(note).toContainText('It does not change the rank, the band or the score.');
      await expect(page.getByRole('region', { name: 'Integrity note' })).toBeVisible();
      await expect(page.locator('body')).not.toContainText(/E2E student|e2e-student|E2E Test College/);
      await note.scrollIntoViewIfNeeded();
      await shot(page, 'mentor', `company-note-${rating.replace(' ', '-')}`);
      await page.getByRole('button', { name: 'Hide details', exact: true }).click();
    }

    // The student sees the logo beside the challenge, and the new name only once an admin approves it.
    const studentContext = await browser.newContext();
    const adminContext = await browser.newContext();
    try {
      const studentPage = await studentContext.newPage();
      const signedIn = await studentContext.request.post(new URL('/api/user/login', appOrigin).toString(), { data: { profileId: e2eProfiles.student, password: e2ePassword } });
      expect(signedIn.status()).toBe(200);
      await studentPage.goto(new URL('/problem-statements', appOrigin).toString());
      const row = studentPage.getByRole('button', { name: new RegExp(title) });
      await expect(row).toBeVisible();
      await expect(row).not.toContainText('Acme Robotics');

      const adminPage = await adminContext.newPage();
      const adminIn = await adminContext.request.post(new URL('/api/user/login', appOrigin).toString(), { data: { profileId: e2eProfiles.admin, password: e2ePassword } });
      expect(adminIn.status()).toBe(200);
      await adminPage.goto(new URL('/admin', appOrigin).toString());
      const waiting = adminPage.getByTestId('pending-name').filter({ hasText: 'Acme Robotics' });
      await shot(adminPage, 'mentor', 'admin-company-name');
      await waiting.getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(waiting).toHaveCount(0);

      await studentPage.reload();
      await expect(row).toContainText('Acme Robotics');
      await expect(row.locator('img[src^="/api/company/images/"]')).toBeVisible();
      await shot(studentPage, 'mentor', 'student-sees-company');
    } finally {
      await adminContext.close();
      await studentContext.close();
    }
  });

  test('a company shortlists a query from the second page and keeps its place in the list', async ({ page }) => {
    assert.ok(testConnection);
    const db = testConnection;
    const title = 'E2E Long Query List';
    const problemId = new mongoose.Types.ObjectId();
    const owner = await db.collection('users').findOne({ profileId: e2eProfiles.hiringManager });
    const student = await db.collection('users').findOne({ profileId: e2eProfiles.student });
    await db.collection('dbproblems').insertOne({
      _id: problemId, title, description: 'Return the names.', difficulty: 'Easy', dbType: 'sql', schemaDefinition: 'CREATE TABLE t (name TEXT);',
      status: 'open', visibility: 'restricted', problemType: 'company', companyId: 'COMP_E2E_TEST', postedBy: owner!._id, postedByRole: 'hiring_manager', createdAt: new Date(),
    });
    const start = Date.now() - 3_600_000;
    const right = (minute: number, studentId: mongoose.Types.ObjectId) => ({
      problemId, studentId, query: `SELECT ${minute}`, actualResult: [], passed: true, error: null, status: 'scored', submittedAt: new Date(start + minute * 1000), shortlistedAt: null,
    });
    // 52 right answers: the student we can name is the last one.
    await db.collection('dbsubmissions').insertMany([
      ...Array.from({ length: 51 }, (_, index) => right(index + 1, new mongoose.Types.ObjectId())), right(60, student!._id as mongoose.Types.ObjectId),
    ]);

    await loginThroughForm(page, e2eProfiles.hiringManager, 'hiring_manager');
    await page.getByTestId('mentor-problem-card').filter({ hasText: title }).getByRole('button', { name: /Inspect Submissions/ }).click();
    const rows = page.getByTestId('db-submission');
    await expect(rows).toHaveCount(50);

    // An answer that arrived meanwhile moves the last row of this page onto the next one.
    await db.collection('dbsubmissions').insertOne(right(0, new mongoose.Types.ObjectId()));
    const more = page.getByRole('button', { name: /^Load more/ });
    await page.route('**/api/db-submissions/for-problem/**', (route) => route.fulfill({ status: 429, json: { error: 'Failed to load database submissions.' } }), { times: 1 });
    await more.click();
    await expect(page.getByText('Failed to load database submissions.')).toBeVisible();
    await expect(rows, 'a failed page leaves the others').toHaveCount(50);
    await more.click();
    await expect(rows, 'no row twice').toHaveCount(52);

    const last = rows.last();
    await expect(last).toContainText('Candidate #53');
    await last.getByRole('button', { name: 'Shortlist', exact: true }).click();
    await expect(last).toContainText(String(student!.username));
    await expect(last).toContainText(String(student!.email));
    await expect(rows).toHaveCount(52);
    await last.getByRole('button', { name: 'Shortlisted · Remove', exact: true }).click();
    await expect(last).toContainText('Candidate #53');
    await expect(last).not.toContainText(String(student!.email));
    await expect(rows).toHaveCount(52);
  });

  test("a company's database challenge is a company challenge, whatever the request says", async ({ page }) => {
    assert.ok(testConnection);
    await loginThroughForm(page, e2eProfiles.hiringManager, 'hiring_manager');
    const title = 'E2E Claimed Mentor Challenge';
    const response = await page.request.post(new URL('/api/db-problems/create', appOrigin).toString(), {
      headers: { Origin: appOrigin },
      data: {
        title, description: 'Return everything.', dbType: 'mongodb', schemaDefinition: JSON.stringify([{ name: 'A', score: 1 }]),
        referenceQuery: JSON.stringify([{ $project: { _id: 0, name: 1 } }]), collegeIds: ['E2E_TEST_COLLEGE'], problemType: 'mentor_challenge',
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    const stored = await testConnection.collection('dbproblems').findOne({ title });
    // The limit to the chosen colleges hangs on this (lib/access canSubmitToProblem).
    expect(stored?.problemType).toBe('company');
    expect(stored?.collegeIds).toEqual(['E2E_TEST_COLLEGE']);
  });

  test('PILOT_MODE leaves mentors only create, share, and the ranked list', async ({ page }) => {
    // The e2e server runs with the flag off (other mentor tests need the extras),
    // so this session reads pilotMode: true from the profile response.
    await page.route('**/api/user/profile', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, pilotMode: true } });
    });
    await loginThroughForm(page, activeMentorProfileId);
    const nav = page.locator('header nav');
    await expect(nav.getByRole('button', { name: 'Problem Statements', exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Dashboard', exact: true })).toHaveCount(0);
    // Mentors land on their challenges instead of the dashboard.
    await expect(page.getByRole('button', { name: /Add Challenge/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Challenges Dashboard' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Classes & Rosters', exact: true })).toHaveCount(0);
    // Pilot mentors see "Challenge" everywhere, never "Assignment".
    await expect(page.locator('body')).not.toContainText(/assignment/i);

    await page.getByRole('button', { name: /Add Challenge/ }).click();
    await expect(page.locator('body')).not.toContainText(/assignment/i);
    const form = page.locator('form').last();
    await expect(form.getByRole('radio')).toHaveCount(3);
    for (const offered of [/^Coding problem/, /^Fix the bug/, /^Code review/]) {
      await expect(form.getByRole('radio', { name: offered })).toHaveCount(1);
    }
    await expect(form).not.toContainText(/Project task|Data science|DevOps/);

    // The AI assistant is offered only where the template allows it, and starts off.
    const assistant = form.getByLabel('Let students use an AI assistant');
    await expect(assistant).toHaveCount(0);
    await form.getByText('Fix the bug', { exact: true }).click();
    await expect(assistant).not.toBeChecked();
    await expect(form.getByLabel('Code students start from')).toBeVisible();
    await assistant.check();
    await form.getByText('Code review', { exact: true }).click();
    await expect(assistant, 'another template starts with it off again').not.toBeChecked();
    await form.getByText('Coding problem', { exact: true }).click();
    await expect(assistant).toHaveCount(0);
    await expect(form.getByText('Assign to Class (Optional)', { exact: true })).toHaveCount(0);
    await shot(page, 'mentor', 'pilot-mode-create-form');

    await page.getByRole('button', { name: 'Hide Form', exact: true }).click();
    await page.getByRole('button', { name: /Inspect Submissions/ }).first().click();
    await expect(page.getByRole('button', { name: 'Rank submissions', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Database Submissions/ })).toHaveCount(0);
    await shot(page, 'mentor', 'pilot-mode-ranked-list');
  });

  test('the edit panel has an AI assistant switch only where the kind of challenge permits it', async ({ page }) => {
    assert.ok(testConnection);
    const db = testConnection;
    const owner = await db.collection('users').findOne({ profileId: e2eProfiles.hiringManager });
    const titles = { debugging: 'E2E Assistant Debugging', algorithm: 'E2E Assistant Algorithm' };
    for (const [templateKind, title] of Object.entries(titles)) {
      await db.collection('problems').insertOne({
        title, templateKind, description: 'Fix it.', difficulty: 'Easy', status: 'open', visibility: 'restricted',
        companyId: 'COMP_E2E_TEST', collegeIds: [], problemType: 'company', problemFormat: 'coding', gradingMode: 'stdin_stdout',
        language: 'python', enabledLanguages: ['python'], testCases: [{ input: 'a', expectedOutput: 'a', hidden: false }],
        postedBy: owner!._id, postedByRole: 'hiring_manager', requiredSkills: [], variants: [], createdAt: new Date(),
      });
    }
    await loginThroughForm(page, e2eProfiles.hiringManager, 'hiring_manager');
    const panel = page.getByRole('region', { name: 'Edit challenge' });
    const assistant = panel.getByRole('checkbox', { name: 'Let students use an AI assistant' });
    const edit = (title: string) => page.getByTestId('mentor-problem-card').filter({ hasText: title }).getByRole('button', { name: 'Edit', exact: true }).click();
    const stored = async () => (await db.collection('problems').findOne({ title: titles.debugging }))?.aiRound?.enabled;

    await edit(titles.algorithm);
    await expect(panel.getByLabel('Title')).toHaveValue(titles.algorithm);
    await expect(assistant).toHaveCount(0);
    await edit(titles.debugging);
    await expect(panel.getByLabel('Title')).toHaveValue(titles.debugging);
    await expect(assistant).not.toBeChecked();
    for (const on of [true, false]) {
      await assistant.setChecked(on);
      await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(panel.getByRole('status')).toHaveText('Saved.');
      expect(await stored()).toBe(on);
      if (on) await shot(page, 'mentor', 'edit-panel-ai-assistant');
    }
  });

  test('mentor edits a published challenge and re-grades after changing tests', async ({ page }) => {
    await loginThroughForm(page, activeMentorProfileId);
    await page.locator('header nav').getByRole('button', { name: 'Problem Statements', exact: true }).click();
    // The pilot-flow test above left one graded submission on this challenge.
    const card = page.getByTestId('mentor-problem-card').filter({ hasText: /E2E Pilot Flow/ }).first();
    await card.getByRole('button', { name: 'Edit', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Edit challenge' });
    const newTitle = 'E2E Pilot Flow edited ' + randomUUID().slice(0, 4);
    await panel.getByLabel('Title').fill(newTitle);
    await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Saved.');
    await expect(page.getByRole('heading', { level: 3, name: newTitle, exact: true })).toBeVisible();

    // Tests that the stored reference solution fails are refused.
    await panel.getByLabel('Expected output 2').fill('4');
    await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(panel.getByRole('alert')).toHaveText('The reference solution does not pass every test case. Fix the tests or the solution and verify again.');
    // A valid change (the e2e runner prints 3) is saved and makes the submission stale.
    await panel.getByLabel('Expected output 2').fill('3');
    await panel.getByLabel('Input 2').fill('0 3');
    await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(panel.getByText('Tests changed. Re-grade 1 submission(s)?', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Re-grade now', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Re-graded with the new tests. Rank submissions again to update AI scores.', { timeout: 20_000 });
    await shot(page, 'mentor', 'challenge-edited-and-regraded');

    // The ranked list downloads as CSV with the agreed columns.
    await card.getByRole('button', { name: /Inspect Submissions/ }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download CSV', exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^challenge-[0-9a-f]{24}-ranking\.csv$/);
    const csvPath = await file.path();
    const csv = (await import('node:fs')).readFileSync(csvPath, 'utf8');
    expect(csv.split(/\r?\n/)[0]).toBe('Rank,Name,USN or email,Pass %,Attempts used,AI score,Flags,Last submitted');
    expect(csv).toContain('E2E student');
  });
});
