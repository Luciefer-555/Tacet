import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

async function expectVisibleWithContainerText(locator: Locator, container: Locator, description: string): Promise<void> {
  try {
    await expect(locator).toBeVisible();
  } catch (error) {
    const visibleText = await container.innerText().catch(() => '<container text unavailable>');
    console.error(`[mentor selector] ${description} not found. Container text:\n${visibleText}`);
    throw error;
  }
}

async function selectRadixOption(page: Page, form: Locator, label: string, optionText: string, stepName: string): Promise<void> {
  const field = form.getByText(label, { exact: true }).locator('..');
  const trigger = field.locator('button[data-slot="select-trigger"]');
  await expectVisibleWithContainerText(trigger, field, `${label} select trigger`);
  await expect(trigger).toBeEnabled();
  await expect(field.locator('select[aria-hidden="true"] option').filter({ hasText: optionText })).toHaveCount(1);
  await trigger.focus();
  await trigger.press('Enter');
  const listbox = page.getByRole('listbox');
  await expectVisibleWithContainerText(listbox, page.locator('body'), `${label} select listbox`);
  const option = listbox.getByRole('option', { name: optionText, exact: true });
  await expectVisibleWithContainerText(option, listbox, `${label} option ${optionText}`);
  await action(page, `${stepName}-selected`, () => option.click());
}

function membershipRequestsPanel(page: Page, className: string): Locator {
  return page.locator('.fixed.inset-0.z-50').filter({
    has: page.getByRole('heading', { name: `Membership Requests: ${className}`, exact: true }),
  });
}

function pendingStudentRow(panel: Locator, email: string): Locator {
  return panel.locator('div.rounded-xl.border').filter({ hasText: email });
}

// Publishing a coding challenge needs a verified reference solution. The e2e code
// runner prints 3 for every program, so every expected output in these tests is 3.
async function verifyReferenceSolution(form: Locator): Promise<void> {
  const verifier = form.getByRole('region', { name: 'Verify tests' });
  await verifier.getByLabel('Reference solution').fill('a, b = map(int, input().split())\nprint(a + b)');
  await verifier.getByRole('button', { name: 'Verify tests', exact: true }).click();
  await expect(verifier.getByRole('status')).toHaveText('All test cases pass. Ready to publish.');
}

async function finishDashboardSplash(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'skip', exact: true })).toBeVisible();
  await action(page, 'dashboard-splash-skipped', () => page.getByRole('button', { name: 'skip', exact: true }).click());
  // Problem Statements is in the nav with or without PILOT_MODE (which hides Dashboard).
  await expect(page.locator('header nav').getByRole('button', { name: 'Problem Statements', exact: true })).toBeVisible();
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

async function loginThroughForm(page: Page, profileId: string): Promise<void> {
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
  expect(meBody.user.role).toBe('mentor');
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

    await keepGoing(page, 'mentor signup UI and pending state', async () => {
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
      expect(mentorProfileId).toMatch(/^tacet@[A-Z]{3}\d{3}$/);
      const registrationMe = await api(page.context().request, 'GET', '/api/user/me');
      expect(registrationMe.status()).toBe(200);
      const registeredUser = (await registrationMe.json()).user;
      expect(registeredUser.role).toBe('mentor');
      expect(registeredUser.mentorApprovalStatus).toBe('pending');

      await expect(page.getByRole('heading', { name: 'Account created', exact: true })).toBeVisible();
      await expect(page.getByText(mentorProfileId, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
      await expect(page.getByText('You’ll need this Profile ID to log in.', { exact: true })).toBeVisible();
      await expect(page.getByText('Your mentor account is awaiting approval.', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'signup-account-created-profile-id');
      await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
      await action(page, 'signup-continue-clicked', () => page.getByRole('button', { name: 'Continue', exact: true }).click());
      await expect(page).toHaveURL(new URL('/', appOrigin).toString());
      await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'pending-approval-screen');
      await action(page, 'pending-signup-page-reloaded', () => page.reload());
      await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
      await shot(page, 'mentor', 'pending-signup-reload-awaiting-approval');
    });

    if (mentorProfileId) {
      await keepGoing(page, 'pending mentor is blocked from class routes', async () => {
        const login = await api(page.context().request, 'POST', '/api/user/login', {
          profileId: mentorProfileId,
          password: e2ePassword,
        });
        expect(login.status()).toBe(200);
        await action(page, 'pending-mentor-session-page-reloaded', () => page.reload());
        await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
        await shot(page, 'mentor', 'pending-mentor-session-awaiting-approval');
        const response = await api(page.context().request, 'GET', '/api/classes');
        expect(response.status()).toBe(403);
        const body = await response.json();
        expect(body.code).toBe('MENTOR_APPROVAL_PENDING');
        await shot(page, 'mentor', 'pending-class-access-denied');
        await expect(page.getByRole('button', { name: 'Problem Statements', exact: true })).toHaveCount(0);
      });

      const admin = await request.newContext({ baseURL: appOrigin });
      try {
        await keepGoing(page, 'admin approves the pending mentor through the API', async () => {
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

    await keepGoing(page, 'approved mentor logs in and reaches dashboard', async () => {
      const logout = await api(page.context().request, 'POST', '/api/user/logout');
      expect(logout.status()).toBe(200);
      await loginThroughForm(page, activeMentorProfileId);
      await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
      await shot(page, 'mentor', 'approved-mentor-dashboard-no-notes-link');
    });
  });

  test('mentor creates a class and manages seeded student join requests', async ({ page }) => {
    const createdClass = await keepGoing(page, 'mentor dashboard and class creation', async () => {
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
      if (!body.class?.id || !body.class?.classId) {
        throw new Error('Class creation response did not include class.id and class.classId.');
      }
      const classData = { id: body.class.id, classId: body.class.classId, name };
      await expect(page.getByText(classData.classId, { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'created-class-code-visible');
      return classData;
    });

    if (!createdClass) throw new Error('Class creation failed in the mentor class journey; join-request steps need its class ID.');
    const studentA = await loginApi(e2eProfiles.student);
    const studentB = await loginApi(e2eProfiles.studentB);
    try {
      await keepGoing(page, 'seeded students create pending requests for the new class', async () => {
        const joinA = await api(studentA, 'POST', `/api/classes/${createdClass!.classId}/join`, { password: 'mentor-class-pass-123' });
        expect([200, 201]).toContain(joinA.status());
        expect((await joinA.json()).status).toBe('pending');
        const joinB = await api(studentB, 'POST', `/api/classes/${createdClass!.classId}/join`, { password: 'mentor-class-pass-123' });
        expect([200, 201]).toContain(joinB.status());
        expect((await joinB.json()).status).toBe('pending');
        await shot(page, 'mentor', 'seeded-student-requests-created');
      });

      await action(page, 'mentor-page-reloaded-after-join-requests', () => page.reload());
      await finishDashboardSplash(page);
      await action(page, 'problem-statements-reopened-after-join-requests', () => page.getByRole('button', { name: 'Problem Statements', exact: true }).click());
      await action(page, 'classes-rosters-reopened-after-join-requests', () => page.getByRole('button', { name: 'Classes & Rosters', exact: true }).click());
      const classCard = page.locator('div.rounded-2xl.border').filter({
        has: page.getByRole('heading', { name: createdClass.name, exact: true }),
      });
      await expect(classCard).toHaveCount(1);
      await shot(page, 'mentor', 'class-card-after-requests-reloaded');

      await keepGoing(page, 'mentor reviews and decides the pending requests', async () => {
        const pendingRequestsButton = classCard.getByRole('button', { name: '2 Pending Requests', exact: true });
        await expectVisibleWithContainerText(pendingRequestsButton, classCard, '2 Pending Requests class-card button');
        await action(page, 'pending-requests-opened', () => pendingRequestsButton.click());
        const modal = page.locator('.fixed.inset-0.z-50').filter({
          has: page.getByRole('heading', { name: /Membership Requests/ }),
        });
        await expectVisibleWithContainerText(modal, page.locator('body'), 'membership requests modal');
        const rowFor = (email: string) => modal.locator('div.rounded-xl.border').filter({ hasText: email });
        const studentARow = rowFor('e2e-student@example.test');
        const studentBRow = rowFor('e2e-student-b@example.test');
        await expectVisibleWithContainerText(studentARow, modal, 'pending row for e2e-student@example.test');
        await expectVisibleWithContainerText(studentBRow, modal, 'pending row for e2e-student-b@example.test');
        await shot(page, 'mentor', 'seeded-join-requests-visible');

        await expect(studentARow.getByRole('button', { name: 'Overview', exact: true })).toHaveCount(0);
        await expect(studentBRow.getByRole('button', { name: 'Overview', exact: true })).toHaveCount(0);
        await shot(page, 'mentor', 'pending-overview-not-offered');

        await action(page, 'student-b-approved', () => studentBRow.getByRole('button', { name: 'Approve', exact: true }).click());
        await expect(page.getByText('Student successfully approved.', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'student-b-approved-result');

        await action(page, 'student-a-rejected', () => studentARow.getByRole('button', { name: 'Reject', exact: true }).click());
        await expect(page.getByText('Student successfully rejectd.', { exact: true })).toBeVisible();
        await shot(page, 'mentor', 'student-a-rejected-result');

        const joinAgain = await api(studentA, 'POST', `/api/classes/${createdClass!.classId}/join`, { password: 'mentor-class-pass-123' });
        expect(joinAgain.status()).toBe(200);
        expect((await joinAgain.json()).status).toBe('pending');
        await shot(page, 'mentor', 'rejected-student-requested-again');

        await action(page, 'requests-modal-closed', () => page.locator('.fixed.inset-0.z-50').first().getByRole('button').first().click());
        await action(page, 'roster-reloaded-for-approve-all', () => page.reload());
        await finishDashboardSplash(page);
        await action(page, 'problem-statements-reopened-for-approve-all', () => page.getByRole('button', { name: 'Problem Statements', exact: true }).click());
        await action(page, 'classes-rosters-reopened-for-approve-all', () => page.getByRole('button', { name: 'Classes & Rosters', exact: true }).click());
        const refreshedCard = page.locator('div.rounded-2xl.border').filter({
          has: page.getByRole('heading', { name: createdClass!.name, exact: true }),
        });
        const refreshedPendingRequestsButton = refreshedCard.getByRole('button', { name: '1 Pending Requests', exact: true });
        await expectVisibleWithContainerText(refreshedPendingRequestsButton, refreshedCard, '1 Pending Requests class-card button');
        await shot(page, 'mentor', 'class-card-before-approve-all');
        await action(page, 'roster-reopened-for-approve-all', () => refreshedPendingRequestsButton.click());
        const updatedRequestsPanel = membershipRequestsPanel(page, createdClass!.name);
        await expectVisibleWithContainerText(updatedRequestsPanel, page.locator('body'), 'membership requests panel for approve-all');
        const reRequestedStudentRow = pendingStudentRow(updatedRequestsPanel, 'e2e-student@example.test');
        await expectVisibleWithContainerText(reRequestedStudentRow, updatedRequestsPanel, 're-requested e2e-student@example.test row');
        const approveAll = updatedRequestsPanel.getByRole('button', { name: 'Approve All (1)', exact: true });
        await expectVisibleWithContainerText(approveAll, updatedRequestsPanel, 'Approve All (1) button');
        await action(page, 'all-pending-requests-approved', () => approveAll.click());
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
    const problemClass = await keepGoing(page, 'mentor creates a class for this problem journey', async () => {
      await loginThroughForm(page, activeMentorProfileId);
      const name = `Mentor Problems ${randomUUID().slice(0, 6)}`;
      const response = await api(page.context().request, 'POST', '/api/classes/create', {
        name,
        password: 'mentor-problems-pass-123',
      });
      expect(response.status()).toBe(201);
      const body = await response.json();
      if (!body.class?.id || !body.class?.classId) {
        throw new Error('Class creation response did not include class.id and class.classId.');
      }
      const created = { id: body.class.id as string, classId: body.class.classId as string, name };
      await shot(page, 'mentor', 'problem-journey-class-created');

      const studentB = await loginApi(e2eProfiles.studentB);
      try {
        const join = await api(studentB, 'POST', `/api/classes/${created.classId}/join`, { password: 'mentor-problems-pass-123' });
        expect([200, 201]).toContain(join.status());
        if ((await join.json()).status !== 'pending') throw new Error('Student B did not enter the pending state for the problem journey class.');
        await shot(page, 'mentor', 'problem-journey-student-join-pending');
        const approval = await api(page.context().request, 'POST', `/api/classes/${created.classId}/requests/${studentBId}/approve`);
        expect(approval.status()).toBe(200);
        await shot(page, 'mentor', 'problem-journey-student-approved');
      } finally {
        await studentB.dispose();
      }
      return created;
    });
    let codingProblemId = '';

    await keepGoing(page, 'mentor posts a class coding problem', async () => {
      if (!problemClass) throw new Error('Problem journey class is unavailable; coding assignment needs its own class.');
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
      await selectRadixOption(
        page, form, 'Assign to Class (Optional)', `${problemClass.name} (${problemClass.classId})`, 'coding-class-picker',
      );
      await selectRadixOption(page, form, 'Target Language', 'Python (3.10+)', 'coding-language-picker');
      await form.locator('textarea[placeholder="e.g. 6"]').first().fill('3');
      await verifyReferenceSolution(form);

      const responsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/problems/create') && response.request().method() === 'POST',
      );
      await action(page, 'coding-assignment-publish-clicked', () => form.getByRole('button', { name: 'Publish Assignment', exact: true }).click());
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      const body = await response.json();
      if (typeof body.problem?._id !== 'string' || !body.problem._id) {
        throw new Error('Coding problem response did not include problem._id.');
      }
      codingProblemId = body.problem._id;
      await expect(page.getByText('Assignment Created & Published!', { exact: true })).toBeVisible();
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

      await page.getByRole('button', { name: 'Details', exact: true }).click();
      await expect(page.getByRole('button', { name: /^Attempt 1 · \d+% · best$/ })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Test results for attempt 1' }).getByText(/^(Passed|Wrong answer|Failed)$/).first()).toBeVisible();
      await expect(page.getByLabel('Code for attempt 1')).toContainText('print(sum(map(int, input().split())))');
      await testConnection!.collection('submissions').updateOne(
        { problemId: new mongoose.Types.ObjectId(codingProblemId) },
        { $set: { rankStale: true } },
      );
      await action(page, 'assignment-list-refreshed-after-stale', () => page.getByRole('button', { name: 'Refresh', exact: true }).click());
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

    await keepGoing(page, 'mentor previews and posts a database problem', async () => {
      if (!problemClass) throw new Error('Problem journey class is unavailable; database assignment needs its own class.');
      await action(page, 'database-assignment-form-reopened', () => page.getByRole('button', { name: '+ Add Assignment', exact: true }).click());
      const form = page.locator('form').last();
      await action(page, 'sql-format-selected', () => form.getByRole('button', { name: /SQL Query.*Relational schema & SQL grading/ }).click());
      const databaseTitle = `E2E Mentor SQL ${randomUUID().slice(0, 6)}`;
      await action(page, 'database-title-filled', () => form.locator('input[placeholder="e.g. Distributed Consensus Engine"]').fill(databaseTitle));
      await action(page, 'database-description-filled', () => form.locator('textarea[placeholder="Explain the problem requirements, constraints, and expected outcome..."]').fill('Return the engineering users from the sample class dataset.'));
      await selectRadixOption(
        page, form, 'Assign to Class (Optional)', `${problemClass.name} (${problemClass.classId})`, 'database-class-picker',
      );
      await action(page, 'database-csv-preview-loaded', () => page.locator('input[type="file"]').setInputFiles({
        name: 'users.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('id,name,role\n1,Alice,engineer\n2,Bob,manager'),
      }));
      await expect(page.getByText('Alice', { exact: true })).toBeVisible();
      await expect(form.getByPlaceholder(/CREATE TABLE users/)).toBeVisible();
      await shot(page, 'mentor', 'database-schema-and-row-preview');

      const responsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/db-problems/create') && response.request().method() === 'POST',
      );
      await action(page, 'database-assignment-publish-clicked', () => form.getByRole('button', { name: 'Publish Assignment', exact: true }).click());
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      expect((await response.json()).success).toBe(true);
      await expect(page.getByText('Assignment Created & Published!', { exact: true })).toBeVisible();
      await shot(page, 'mentor', 'database-assignment-published');
    });

    await keepGoing(page, 'mentor dashboard statistics and problem scope checks', async () => {
      if (!problemClass) throw new Error('Problem journey class is unavailable; scoped auto-promote needs its class ID.');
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

      const scoped = await api(page.context().request, 'POST', '/api/test-sessions/auto-promote', { classId: problemClass.id });
      expect(scoped.status()).toBe(200);
      expect((await scoped.json()).success).toBe(true);
      await shot(page, 'mentor', 'filtered-auto-promote-result');

      const unfiltered = await api(page.context().request, 'POST', '/api/test-sessions/auto-promote', {});
      expect(unfiltered.status()).toBe(400);
      expect((await unfiltered.json()).error).toBe('A classId or problemId filter is required.');
      await shot(page, 'mentor', 'unfiltered-auto-promote-rejected');
    });
  });

  test('@smoke pilot flow: mentor shares a challenge, student solves it from the link, mentor ranks it', async ({ page }) => {
    // 1. Mentor creates a restricted coding challenge with a sample and a hidden test.
    await loginThroughForm(page, activeMentorProfileId);
    await page.getByRole('button', { name: 'Problem Statements', exact: true }).click();
    await page.getByRole('button', { name: /Add Assignment/ }).click();
    const form = page.locator('form').last();
    await form.getByRole('button', { name: /Coding.*Sandbox execution & test cases/ }).click();
    const title = 'E2E Pilot Flow ' + randomUUID().slice(0, 6);
    await form.locator('input[placeholder="e.g. Distributed Consensus Engine"]').fill(title);
    await form.locator('textarea[placeholder="Explain the problem requirements, constraints, and expected outcome..."]').fill('Read two integers and print their sum.');
    await selectRadixOption(page, form, 'Target Language', 'Python (3.10+)', 'pilot-language-picker');
    // The e2e code runner prints 3 for every program, so both cases expect 3.
    await form.locator('textarea[placeholder^="e.g. 5"]').first().fill('1 2');
    await form.locator('textarea[placeholder="e.g. 6"]').first().fill('3');
    await form.getByRole('button', { name: 'Add Case', exact: true }).click();
    await form.locator('textarea[placeholder^="e.g. 5"]').nth(1).fill('2 1');
    await form.locator('textarea[placeholder="e.g. 6"]').nth(1).fill('3');
    await form.getByText('Case 2', { exact: true }).locator('xpath=../..').getByRole('checkbox').click();
    await expect(form.getByRole('button', { name: 'Publish Assignment', exact: true })).toBeDisabled();
    await verifyReferenceSolution(form);
    const created = page.waitForResponse((response) => response.url().endsWith('/api/problems/create') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Publish Assignment', exact: true }).click();
    const createdResponse = await created;
    expect(createdResponse.status()).toBe(201);
    const problemId = (await createdResponse.json()).problem._id as string;
    await expect(page.getByText('Assignment Created & Published!', { exact: true })).toBeVisible();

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
    await shot(page, 'mentor', 'pilot-ranked-list-with-breakdown');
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
    await expect(form.getByRole('button', { name: /Coding.*Sandbox execution & test cases/ })).toBeVisible();
    for (const hidden of [/Open-Ended/, /SQL Query/, /MongoDB/]) {
      await expect(form.getByRole('button', { name: hidden })).toHaveCount(0);
    }
    await expect(form.getByText('Assign to Class (Optional)', { exact: true })).toHaveCount(0);
    await expect(form.getByLabel('Attempts per student')).toBeVisible();
    await shot(page, 'mentor', 'pilot-mode-create-form');

    await page.getByRole('button', { name: 'Hide Form', exact: true }).click();
    await page.getByRole('button', { name: /Inspect Submissions/ }).first().click();
    await expect(page.getByRole('button', { name: 'Rank submissions', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Database Submissions/ })).toHaveCount(0);
    await shot(page, 'mentor', 'pilot-mode-ranked-list');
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
