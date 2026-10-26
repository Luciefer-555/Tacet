import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import { request, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import { appOrigin } from './env';
import { e2eClass, e2eIds, e2ePassword, e2eProfiles } from './support/accounts';
import { expect, shot, test, writeFindings } from './support/fixtures';

const testMongoUriEnv = 'E2E_TEST_MONGODB_URI';
let testConnection: Connection | undefined;
let mentorEmail = '';
let mentorProfileId = '';
let activeMentorProfileId: string = e2eProfiles.mentor;
let createdClass: { id: string; classId: string; name: string } | undefined;
let codingProblemId = '';
let studentAId = '';
let studentBId = '';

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

// Softly records an unexpected UI/API failure and continues into later journey steps.
async function keepGoing(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await test.step(name, run);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    test.info().annotations.push({ type: 'app-bug-or-flow-failure', description: `${name}: ${detail}` });
    console.error(`[mentor journey] ${name} failed; continuing: ${detail}`);
    expect.soft(detail, `${name} should complete; see the attached step failure`).toBe('No failure');
  }
}

async function loginThroughForm(page: Page, profileId: string): Promise<void> {
  await page.goto('/login');
  await shot(page, 'mentor', 'login-page-arrival');
  await action(page, 'login-profile-id-filled', () => page.locator('#profileId').fill(profileId));
  await action(page, 'login-password-filled', () => page.locator('#password').fill(e2ePassword));
  const responsePromise = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/login') && response.request().method() === 'POST',
  );
  await action(page, 'login-submit-clicked', () => page.getByRole('button', { name: 'Log In', exact: true }).click());
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  const me = await api(page.context().request, 'GET', '/api/user/me');
  expect(me.status()).toBe(200);
  expect((await me.json()).user.role).toBe('mentor');
  await expect(page.getByRole('button', { name: 'skip', exact: true })).toBeVisible();
  await action(page, 'dashboard-splash-skipped', () => page.getByRole('button', { name: 'skip', exact: true }).click());
  await expect(page.getByRole('button', { name: 'Dashboard', exact: true })).toBeVisible();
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
    const studentA = await testConnection.collection('users').findOne({ profileId: e2eProfiles.student });
    const studentB = await testConnection.collection('users').findOne({ profileId: e2eProfiles.studentB });
    assert.ok(studentA, 'Global setup must seed student A.');
    assert.ok(studentB, 'Global setup must seed student B.');
    studentAId = studentA._id.toString();
    studentBId = studentB._id.toString();
  });

  test.afterAll(async () => {
    await testConnection?.close();
    await writeFindings('mentor');
  });

  test('mentor signs up pending, is blocked, then logs in after admin approval', async ({ page }) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
    mentorEmail = `mentor-journey-${suffix}@example.test`;

    await keepGoing('mentor signup UI and pending state', async () => {
      await page.goto('/signup');
      await shot(page, 'mentor', 'signup-arrival');
      await action(page, 'mentor-role-selected', () => page.getByRole('button', { name: /^Mentor\b/ }).click());
      await action(page, 'signup-name-filled', () => page.locator('#fullName').fill(`Mentor Journey ${suffix}`));
      await action(page, 'signup-email-filled', () => page.locator('#email').fill(mentorEmail));
      await action(page, 'signup-phone-filled', () => page.locator('#phone').fill(`+1 555 222-${Math.floor(1000 + Math.random() * 9000)}`));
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
      const body = await response.json();
      expect(body.user.role).toBe('mentor');
      expect(body.user.mentorApprovalStatus).toBe('pending');
      mentorProfileId = body.user.profileId;

      await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'pending-approval-screen');
      await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
    });

    if (mentorProfileId) {
      await keepGoing('pending mentor is blocked from class routes', async () => {
        const response = await api(page.context().request, 'GET', '/api/classes');
        expect(response.status()).toBe(403);
        const body = await response.json();
        expect(body.code).toBe('MENTOR_APPROVAL_PENDING');
        await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
        await shot(page, 'mentor', 'pending-class-access-denied');
        await expect(page.getByRole('button', { name: 'Problem Statements', exact: true })).toHaveCount(0);
      });

      const admin = await request.newContext({ baseURL: appOrigin });
      try {
        await keepGoing('admin approves the pending mentor through the API', async () => {
          expect((await api(admin, 'POST', '/api/user/login', {
            profileId: e2eProfiles.admin,
            password: e2ePassword,
          })).status()).toBe(200);
          const pendingResponse = await api(admin, 'GET', '/api/admin/mentors');
          expect(pendingResponse.status()).toBe(200);
          const pending = await pendingResponse.json();
          const mentor = pending.mentors.find((candidate: { email: string }) => candidate.email === mentorEmail);
          expect(mentor).toBeTruthy();
          const approval = await api(admin, 'PATCH', `/api/admin/mentors/${mentor.id}`, { decision: 'approve' });
          expect(approval.status()).toBe(200);
          expect((await approval.json()).mentor.mentorApprovalStatus).toBe('approved');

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
        await admin.dispose();
      }
    }

    await keepGoing('approved mentor logs in and reaches dashboard', async () => {
      const logout = await api(page.context().request, 'POST', '/api/user/logout');
      expect(logout.status()).toBe(200);
      await loginThroughForm(page, activeMentorProfileId);
      await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
      await shot(page, 'mentor', 'approved-mentor-dashboard-no-notes-link');
    });
  });

  test('mentor creates a class and manages seeded student join requests', async ({ page }) => {
    await keepGoing('mentor dashboard and class creation', async () => {
      await loginThroughForm(page, activeMentorProfileId);
      await action(page, 'problem-statements-tab-opened', () => page.getByRole('button', { name: 'Problem Statements', exact: true }).click());
      await expect(page.getByRole('button', { name: /Add Assignment/ })).toBeVisible();
      await shot(page, 'mentor', 'problem-statements-arrival');
      await action(page, 'classes-rosters-tab-opened', () => page.getByRole('button', { name: 'Classes & Rosters', exact: true }).click());
      await expect(page.getByRole('heading', { name: 'Mentor Classes & Rosters', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'classes-rosters-arrival');
      await action(page, 'create-class-modal-opened', () => page.getByRole('button', { name: 'Create Class', exact: true }).first().click());
      await expect(page.getByRole('heading', { name: 'Create a New Class', exact: true })).toBeVisible();

      const name = `Mentor Journey ${randomUUID().slice(0, 6)}`;
      const password = 'mentor-class-pass-123';
      await action(page, 'class-name-filled', () => page.getByPlaceholder('e.g. CS301 - Systems Programming').fill(name));
      await action(page, 'class-password-filled', () => page.getByPlaceholder('Min 4 characters (e.g. CS301Pass!)').fill(password));
      const created = page.waitForResponse((response) =>
        response.url().endsWith('/api/classes/create') && response.request().method() === 'POST',
      );
      await action(page, 'class-create-submit-clicked', () =>
        page.locator('form').filter({ has: page.getByPlaceholder('e.g. CS301 - Systems Programming') })
          .getByRole('button', { name: 'Create Class', exact: true }).click(),
      );
      const response = await created;
      expect(response.status()).toBe(201);
      const body = await response.json();
      createdClass = { id: body.class.id, classId: body.class.classId, name };
      await expect(page.getByText(createdClass.classId, { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'created-class-code-visible');
    });

    if (!createdClass) return;
    const studentA = await loginApi(e2eProfiles.student);
    const studentB = await loginApi(e2eProfiles.studentB);
    try {
      await keepGoing('seeded students create pending requests for the new class', async () => {
        const joinA = await api(studentA, 'POST', `/api/classes/${createdClass!.classId}/join`, { password: 'mentor-class-pass-123' });
        expect([200, 201]).toContain(joinA.status());
        expect((await joinA.json()).status).toBe('pending');
        const joinB = await api(studentB, 'POST', `/api/classes/${createdClass!.classId}/join`, { password: 'mentor-class-pass-123' });
        expect([200, 201]).toContain(joinB.status());
        expect((await joinB.json()).status).toBe('pending');
        await shot(page, 'mentor', 'seeded-student-requests-created');
      });

      await keepGoing('mentor reviews and decides the pending requests', async () => {
        const classCard = page.getByText(createdClass!.classId, { exact: true }).locator('xpath=../../../..');
        await expect(classCard.getByRole('button', { name: /Pending Requests/ })).toBeVisible();
        await action(page, 'pending-requests-opened', () => classCard.getByRole('button', { name: /Pending Requests/ }).click());
        await expect(page.getByText('E2E student A', { exact: true })).toBeVisible();
        await expect(page.getByText('E2E student B', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'seeded-join-requests-visible');

        // App bug: pending request rows offer Overview, but the overview route requires
        // approved membership. Record the real 404 and continue with the decisions.
        test.info().annotations.push({
          type: 'app-bug',
          description: 'Pending request Overview is offered by the UI, but the overview API returns 404 until the student is approved.',
        });
        const overview = page.waitForResponse((item) => item.url().includes('/students/') && item.url().endsWith('/overview'));
        const studentBRow = page.getByText('E2E student B', { exact: true }).locator('xpath=../../..');
        await action(page, 'pending-student-overview-clicked', () => studentBRow.getByRole('button', { name: 'Overview', exact: true }).click());
        expect((await overview).status()).toBe(404);
        await expect(page.getByText('Failed to load student class overview.', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'pending-student-overview-404');
        await action(page, 'pending-overview-error-closed', () => page.locator('.fixed.inset-0.z-50').last().getByRole('button').first().click());

        const refreshedStudentBRow = page.getByText('E2E student B', { exact: true }).locator('xpath=../../..');
        await action(page, 'student-b-approved', () => refreshedStudentBRow.getByRole('button', { name: 'Approve', exact: true }).click());
        await expect(page.getByText('Student successfully approved.', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'student-b-approved-result');

        const studentARow = page.getByText('E2E student A', { exact: true }).locator('xpath=../../..');
        await action(page, 'student-a-rejected', () => studentARow.getByRole('button', { name: 'Reject', exact: true }).click());
        await expect(page.getByText('Student successfully rejectd.', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'student-a-rejected-result');

        const joinAgain = await api(studentA, 'POST', `/api/classes/${createdClass!.classId}/join`, { password: 'mentor-class-pass-123' });
        expect(joinAgain.status()).toBe(200);
        expect((await joinAgain.json()).status).toBe('pending');
        await shot(page, 'mentor', 'rejected-student-requested-again');

        await action(page, 'requests-modal-closed', () => page.locator('.fixed.inset-0.z-50').first().getByRole('button').first().click());
        const refreshedCard = page.getByText(createdClass!.classId, { exact: true }).locator('xpath=../../../..');
        await expect(refreshedCard.getByRole('button', { name: 'Manage Roster', exact: true })).toBeVisible();
        await action(page, 'roster-reopened', () => refreshedCard.getByRole('button', { name: 'Manage Roster', exact: true }).click());
        await expect(page.getByText('E2E student A', { exact: true })).toBeVisible();
        await action(page, 'all-pending-requests-approved', () => page.getByRole('button', { name: 'Approve All (1)', exact: true }).click());
        await expect(page.getByText('Approved 1 students!', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'approve-all-result');

        const overviewResponse = await api(page.context().request, 'GET',
          `/api/classes/${createdClass!.classId}/students/${studentBId}/overview`);
        expect(overviewResponse.status()).toBe(200);
        expect((await overviewResponse.json()).student.username).toBe('E2E student B');
        await shot(page, 'mentor', 'approved-student-overview-loaded');
      });
    } finally {
      await studentA.dispose();
      await studentB.dispose();
    }
  });

  test('mentor posts coding and database problems, views submissions, stats, and scoped auto-promote', async ({ page }) => {
    await keepGoing('mentor posts a class coding problem', async () => {
      await loginThroughForm(page, activeMentorProfileId);
      await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
      await action(page, 'problem-statements-opened', () => page.getByRole('button', { name: 'Problem Statements', exact: true }).click());
      await expect(page.getByRole('button', { name: /Add Assignment/ })).toBeVisible();
      await shot(page, 'mentor', 'assignments-page-arrival');
      await action(page, 'coding-assignment-form-opened', () => page.getByRole('button', { name: /Add Assignment/ }).click());

      const form = page.locator('form').last();
      await action(page, 'coding-format-selected', () => form.getByRole('button', { name: /Coding.*Sandbox execution & test cases/ }).click());
      const codingTitle = `E2E Mentor Coding ${randomUUID().slice(0, 6)}`;
      await action(page, 'coding-title-filled', () => form.locator('input[placeholder="e.g. Distributed Consensus Engine"]').fill(codingTitle));
      await action(page, 'coding-description-filled', () => form.locator('textarea[placeholder="Explain the problem requirements, constraints, and expected outcome..."]').fill('Read five integers and print their sum.'));
      await action(page, 'coding-class-picker-opened', () => form.locator('[role="combobox"]').nth(1).click());
      await action(page, 'coding-class-assigned', () => page.getByRole('option', { name: `${createdClass!.name} (${createdClass!.classId})`, exact: true }).click());
      await action(page, 'coding-language-picker-opened', () => form.locator('[role="combobox"]').nth(2).click());
      await action(page, 'coding-language-python-selected', () => page.getByRole('option', { name: 'Python (3.10+)', exact: true }).click());

      const responsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/problems/create') && response.request().method() === 'POST',
      );
      await action(page, 'coding-assignment-publish-clicked', () => form.getByRole('button', { name: 'Publish Assignment', exact: true }).click());
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      const body = await response.json();
      codingProblemId = body.problem._id;
      await expect(page.getByRole('heading', { name: 'Assignment Created & Published!', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-assignment-published');

      await action(page, 'coding-assignment-submissions-opened', () => page.getByRole('button', { name: 'Inspect Submissions Now', exact: true }).click());
      await expect(page.getByText('0 submission(s)', { exact: true })).toBeVisible();
      await expect(page.getByText('No submissions yet.', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-submissions-empty-state');

      const studentB = await loginApi(e2eProfiles.studentB);
      try {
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
      await action(page, 'assignment-list-refreshed', () => page.getByRole('button', { name: 'Refresh', exact: true }).click());
      await expect(page.getByText('1 submission(s)', { exact: true })).toBeVisible();
      await expect(page.getByText('E2E student B', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'coding-submission-visible');
    });

    await keepGoing('mentor previews and posts a database problem', async () => {
      await action(page, 'new-problem-form-reset', () => page.getByRole('button', { name: '+ Post Another Problem', exact: true }).click());
      const form = page.locator('form').last();
      await action(page, 'sql-format-selected', () => form.getByRole('button', { name: /SQL Query.*Relational schema & SQL grading/ }).click());
      const databaseTitle = `E2E Mentor SQL ${randomUUID().slice(0, 6)}`;
      await action(page, 'database-title-filled', () => form.locator('input[placeholder="e.g. Distributed Consensus Engine"]').fill(databaseTitle));
      await action(page, 'database-description-filled', () => form.locator('textarea[placeholder="Explain the problem requirements, constraints, and expected outcome..."]').fill('Return the engineering users from the sample class dataset.'));
      await action(page, 'database-class-picker-opened', () => form.locator('[role="combobox"]').nth(1).click());
      await action(page, 'database-class-assigned', () => page.getByRole('option', { name: `${createdClass!.name} (${createdClass!.classId})`, exact: true }).click());
      await action(page, 'database-csv-preview-loaded', () => page.locator('input[type="file"]').setInputFiles({
        name: 'mentor-users.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('id,name,role\n1,Alice,engineer\n2,Bob,manager'),
      }));
      await expect(page.getByText('Alice', { exact: true })).toBeVisible();
      await expect(form.locator('textarea[placeholder="CREATE TABLE users (id INT, role TEXT);\nINSERT INTO users VALUES (1, \'engineer\');"]')).toBeVisible();
      await shot(page, 'mentor', 'database-schema-and-row-preview');

      const responsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/db-problems/create') && response.request().method() === 'POST',
      );
      await action(page, 'database-assignment-publish-clicked', () => form.getByRole('button', { name: 'Publish Assignment', exact: true }).click());
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      expect((await response.json()).success).toBe(true);
      await expect(page.getByRole('heading', { name: 'Assignment Created & Published!', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'database-assignment-published');
    });

    await keepGoing('mentor dashboard statistics and problem scope checks', async () => {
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

      const scoped = await api(page.context().request, 'POST', '/api/test-sessions/auto-promote', { classId: createdClass!.id });
      expect(scoped.status()).toBe(200);
      expect((await scoped.json()).success).toBe(true);
      await shot(page, 'mentor', 'filtered-auto-promote-result');

      const unfiltered = await api(page.context().request, 'POST', '/api/test-sessions/auto-promote', {});
      expect(unfiltered.status()).toBe(400);
      expect((await unfiltered.json()).error).toBe('A classId or problemId filter is required.');
      await shot(page, 'mentor', 'unfiltered-auto-promote-rejected');
    });
  });
});
