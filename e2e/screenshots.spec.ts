import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import mongoose, { type Connection } from 'mongoose';
import { expect, test, type Page } from '@playwright/test';
import { appOrigin } from './env';
import { e2eIds, e2ePassword, e2eProfiles } from './support/accounts';
import { resetAndSeedE2eDatabase } from './support/seed';

const screenshotDir = path.join(process.cwd(), 'screenshots');
const isolatedMongoUriEnv = 'E2E_TEST_MONGODB_URI';
let seedConnection: Connection | undefined;

async function resetDatabase(): Promise<void> {
  const uri = process.env[isolatedMongoUriEnv];
  assert.ok(uri, 'Global setup did not provide the isolated E2E MongoDB URI.');
  const databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''));
  assert.match(databaseName, /test/i, 'Refusing to reset a non-test database.');
  if (!seedConnection) seedConnection = await mongoose.createConnection(uri).asPromise();
  await resetAndSeedE2eDatabase(seedConnection);
}

async function capture(page: Page, name: string): Promise<void> {
  await mkdir(screenshotDir, { recursive: true });
  const file = path.join(screenshotDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false, animations: 'disabled' });
  console.log(`Screenshot saved: ${file}`);
}

async function desktop(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
}

async function login(page: Page, profileId: string, destination = '/problem-statements'): Promise<void> {
  const response = await page.context().request.post(`${appOrigin}/api/user/login`, {
    data: { profileId, password: e2ePassword },
    timeout: 10_000,
  });
  expect(response.status(), `Login failed for ${profileId}`).toBe(200);
  await page.goto(destination);
  if (destination === '/problem-statements') {
    const heading = profileId === e2eProfiles.mentor ? 'Assignments Dashboard' : 'Problem Statements';
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
}

async function database(): Promise<Connection> {
  await resetDatabase();
  assert.ok(seedConnection);
  return seedConnection;
}

test.beforeEach(async () => {
  await database();
});

test.afterAll(async () => {
  await seedConnection?.close();
});

test('mentor form and seeded share panel screenshots', async ({ page }) => {
  await desktop(page);
  await login(page, e2eProfiles.mentor);

  await page.getByRole('button', { name: /\+ Add Assignment/ }).click();
  const form = page.locator('form').last();
  await expect(form.getByRole('button', { name: /Coding.*Sandbox execution & test cases/ })).toBeVisible();
  await form.getByRole('button', { name: /Coding.*Sandbox execution & test cases/ }).click();
  await expect(form.getByText('Step 3: Coding Execution & Grading Mode')).toBeVisible();
  const languageField = form.getByText('Target Language', { exact: true }).locator('..');
  const languageTrigger = languageField.locator('button[data-slot="select-trigger"]');
  await languageTrigger.focus();
  await languageTrigger.press('Enter');
  await page.getByRole('option', { name: 'Python (3.10+)', exact: true }).click();
  const pythonLabel = form.locator('label').filter({ hasText: /^PYTHON$/ }).locator('input[type="checkbox"]');
  await pythonLabel.check();
  await form.getByLabel('python starter code').fill('import sys\n\n# Write a solution here');
  await form.getByRole('button', { name: 'Add Case', exact: true }).click();
  await form.getByText('Hidden', { exact: true }).nth(1).click();

  await form.getByText('Enabled languages for this challenge').scrollIntoViewIfNeeded();
  await capture(page, 'mentor-problem-form-languages-starter');
  await form.getByText(/Stdin \/ Stdout Test Cases/).scrollIntoViewIfNeeded();
  await capture(page, 'mentor-problem-form-visible-hidden-tests');

  // The fixture is reset for this spec, so these share actions never touch a real problem.
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  const shareButton = page.getByRole('button', { name: 'Share Link', exact: true }).first();
  await expect(shareButton).toBeVisible();
  const shareResponse = page.waitForResponse((response) => response.url().endsWith(`/api/problems/${e2eIds.mentorProblem}/share`) && response.request().method() === 'GET');
  await shareButton.click();
  expect((await shareResponse).status()).toBe(200);
  await expect(page.getByText(e2eIds.mentorProblemShareCode, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy code', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy link', exact: true })).toBeVisible();
  await expect(page.getByLabel('Expires')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Regenerate', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Revoke', exact: true })).toBeVisible();
  await capture(page, 'mentor-share-panel');

  let sharePatchCalls = 0;
  page.on('request', (request) => {
    if (request.url().endsWith(`/api/problems/${e2eIds.mentorProblem}/share`) && request.method() === 'PATCH') sharePatchCalls++;
  });
  const revokeButton = page.getByRole('button', { name: 'Revoke', exact: true });
  await revokeButton.click();
  const revokeDialog = page.getByRole('dialog');
  await expect(revokeDialog).toBeVisible();
  await expect(revokeDialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await expect(revokeDialog).toContainText('The code will stop working. Students who already opened the problem with this code will lose access.');
  await capture(page, 'mentor-revoke-confirm');
  await revokeDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(revokeDialog).toBeHidden();
  await expect(revokeButton).toBeFocused();
  expect(sharePatchCalls).toBe(0);

  await revokeButton.click();
  await expect(revokeDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(revokeDialog).toBeHidden();
  await expect(revokeButton).toBeFocused();
  expect(sharePatchCalls).toBe(0);

  const revokeResponse = page.waitForResponse((response) => response.url().endsWith(`/api/problems/${e2eIds.mentorProblem}/share`) && response.request().method() === 'PATCH');
  await revokeButton.click();
  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole('button', { name: 'Revoke link', exact: true }).click();
  expect((await revokeResponse).status()).toBe(200);
  await expect(revokeDialog).toBeHidden();
  expect(sharePatchCalls).toBe(1);

  const regenerateButton = page.getByRole('button', { name: 'Regenerate', exact: true });
  await regenerateButton.click();
  const regenerateDialog = page.getByRole('dialog');
  await expect(regenerateDialog).toBeVisible();
  await expect(regenerateDialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await expect(regenerateDialog).toContainText('The old code and link will stop working. Students who already opened the problem with the old code will lose access.');
  await capture(page, 'mentor-regenerate-confirm');
  await regenerateDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(regenerateDialog).toBeHidden();
  await expect(regenerateButton).toBeFocused();
  expect(sharePatchCalls).toBe(1);

  await regenerateButton.click();
  await expect(regenerateDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(regenerateDialog).toBeHidden();
  await expect(regenerateButton).toBeFocused();
  expect(sharePatchCalls).toBe(1);

  const regenerateResponse = page.waitForResponse((response) => response.url().endsWith(`/api/problems/${e2eIds.mentorProblem}/share`) && response.request().method() === 'PATCH');
  await regenerateButton.click();
  await expect(regenerateDialog).toBeVisible();
  await regenerateDialog.getByRole('button', { name: 'Regenerate link', exact: true }).click();
  expect((await regenerateResponse).status()).toBe(200);
  expect(sharePatchCalls).toBe(2);
  await expect(page.getByRole('button', { name: 'Revoke', exact: true })).toBeVisible();
  await capture(page, 'mentor-share-regenerated');
});

test('student challenge entry and access-denied screenshots', async ({ page }) => {
  await desktop(page);
  await login(page, e2eProfiles.student);
  await expect(page.getByLabel('Open a challenge link code')).toBeVisible();
  await capture(page, 'student-open-by-code');

  // A malformed code ("O" is not in the share-code alphabet) is refused on the entry page itself.
  await page.locator('#open-challenge-code').fill('BADCODE2');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This code is invalid, expired, or not available to you. Ask your mentor for a new link.' })).toBeVisible();
  await expect(page).toHaveURL(/\/problem-statements|\/$/);
  await capture(page, 'student-open-code-malformed');

  // A well-formed code the student cannot open gets the same message on the challenge page.
  await page.locator('#open-challenge-code').fill('BADCQDE2');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Challenge unavailable', exact: true })).toBeVisible();
  await expect(page.getByText('This code is invalid, expired, or not available to you. Ask your mentor for a new link.', { exact: true })).toBeVisible();
  await capture(page, 'student-open-code-generic-error');

  await page.goto('/problem-statements');
  const problemId = page.locator('#problemId');
  await problemId.fill(e2eIds.mentorProblem);
  const detailResponse = page.waitForResponse((response) => response.url().endsWith(`/api/problems/${e2eIds.mentorProblem}`) && response.request().method() === 'GET');
  await detailResponse;
  await page.locator('#open-challenge-code').scrollIntoViewIfNeeded();
  const db = seedConnection;
  assert.ok(db);
  await db.collection('problems').updateOne({ _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) }, { $set: { collegeId: 'ANOTHER_COLLEGE' } });
  await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
  await expect(page.getByRole('heading', { name: 'Challenge unavailable', exact: true })).toBeVisible();
  await capture(page, 'challenge-access-denied-generic-not-found');
});

test('challenge workspace screenshots: load, run, submit, fullscreen, and mobile', async ({ page }) => {
  await desktop(page);
  await login(page, e2eProfiles.studentB, '/problem-statements');

  let releaseLoad!: () => void;
  let interceptedLoad!: () => void;
  const loadIntercepted = new Promise<void>((resolve) => { interceptedLoad = resolve; });
  const loadGate = new Promise<void>((resolve) => { releaseLoad = resolve; });
  await page.route(`**/api/challenges/${e2eIds.mentorProblemShareCode}`, async (route) => {
    interceptedLoad();
    await loadGate;
    await route.continue();
  });
  const navigation = page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
  await loadIntercepted;
  await expect(page.getByText('Loading challenge…', { exact: true })).toBeVisible();
  await capture(page, 'challenge-loading');
  releaseLoad();
  await navigation;
  await expect(page.getByRole('heading', { name: 'E2E Add Two Numbers', exact: true })).toBeVisible();
  await page.unroute(`**/api/challenges/${e2eIds.mentorProblemShareCode}`);
  await capture(page, 'challenge-default');

  const language = page.getByLabel('Language');
  await language.click();
  await page.keyboard.press('Alt+ArrowDown');
  await capture(page, 'challenge-language-dropdown-open');
  await page.keyboard.press('Escape');

  const editor = page.locator('.cm-content[contenteditable="true"]').first();
  await editor.fill('a, b = map(int, input().split())\nprint(a + b)');
  let releaseRun!: () => void;
  let interceptedRun!: () => void;
  const runIntercepted = new Promise<void>((resolve) => { interceptedRun = resolve; });
  const runGate = new Promise<void>((resolve) => { releaseRun = resolve; });
  await page.route('**/api/submissions/run', async (route) => {
    interceptedRun();
    await runGate;
    await route.continue();
  });
  const runResponse = page.waitForResponse((response) => response.url().endsWith('/api/submissions/run') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await runIntercepted;
  await expect(page.getByRole('button', { name: 'Working…', exact: true })).toBeVisible();
  await capture(page, 'challenge-running');
  releaseRun();
  expect((await runResponse).status()).toBe(200);
  await expect(page.getByRole('tab', { name: 'Result', exact: true })).toBeVisible();
  await expect(page.getByText('Passed', { exact: true })).toBeVisible();
  await capture(page, 'challenge-run-result');
  await page.unroute('**/api/submissions/run');

  const submissionResponse = page.waitForResponse((response) => response.url().endsWith('/api/submissions/create') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  expect((await submissionResponse).status()).toBe(201);
  await expect(page.getByText(/^Submission received./)).toBeVisible();
  await page.getByRole('button', { name: 'My Submissions', exact: true }).click();
  await expect(page.getByText('submitted', { exact: true })).toBeVisible();
  await capture(page, 'challenge-my-submissions');

  const fullscreenButton = page.getByRole('button', { name: 'Fullscreen editor', exact: true });
  await fullscreenButton.click();
  await expect(page.getByRole('button', { name: 'Exit fullscreen editor', exact: true })).toBeVisible();
  await capture(page, 'challenge-fullscreen-editor');
  await page.keyboard.press('Escape');
  await expect(fullscreenButton).toBeFocused();
  await fullscreenButton.click();
  await expect(page.getByRole('button', { name: 'Exit fullscreen editor', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Exit fullscreen editor', exact: true }).click();
  await expect(fullscreenButton).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileSections = page.getByRole('navigation', { name: 'Challenge sections', exact: true });
  const mobileProblemTab = mobileSections.getByRole('button', { name: 'Problem', exact: true });
  await expect(mobileProblemTab).toBeVisible();
  await expect(mobileProblemTab).toHaveAttribute('aria-current', 'page');
  await capture(page, 'challenge-mobile-problem-390x844');
  const mobileEditorTab = mobileSections.getByRole('button', { name: 'Editor', exact: true });
  await mobileEditorTab.click();
  await expect(mobileEditorTab).toHaveAttribute('aria-current', 'page');
  const mobileCodeEditor = page.getByRole('textbox', { name: 'Challenge code editor', exact: true });
  await expect(mobileCodeEditor).toHaveCount(1);
  await expect(mobileCodeEditor).toBeVisible();
  await capture(page, 'challenge-mobile-editor-390x844');
  const mobileTestCaseTab = page.getByRole('tab', { name: 'Test Case', exact: true });
  const mobileResultTab = page.getByRole('tab', { name: 'Result', exact: true });
  await mobileTestCaseTab.click();
  await expect(mobileTestCaseTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Case 1', exact: true })).toBeVisible();
  await page.getByLabel('Use custom input').check();
  await expect(page.getByLabel('Custom input', { exact: true })).toBeVisible();
  await capture(page, 'challenge-mobile-test-cases-390x844');
  await page.getByLabel('Use custom input').uncheck();
  await mobileResultTab.click();
  await expect(mobileResultTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Passed', { exact: true })).toBeVisible();
  await capture(page, 'challenge-mobile-result-390x844');
});

test('challenge screenshots: revoked, expired, and rate limited', async ({ page }) => {
  await desktop(page);
  const db = await database();
  await login(page, e2eProfiles.student);

  await db.collection('problems').updateOne({ _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) }, { $set: { shareRevokedAt: new Date() } });
  await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
  await expect(page.getByRole('heading', { name: 'Challenge unavailable', exact: true })).toBeVisible();
  await capture(page, 'challenge-revoked-generic-not-found');

  await db.collection('problems').updateOne({ _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) }, { $set: { shareRevokedAt: null, shareExpiresAt: new Date(Date.now() - 1000) } });
  await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
  await expect(page.getByRole('heading', { name: 'Challenge unavailable', exact: true })).toBeVisible();
  await capture(page, 'challenge-expired-generic-not-found');

  await db.collection('problems').updateOne({ _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) }, { $set: { shareExpiresAt: null } });
  await page.context().clearCookies();
  await page.context().setExtraHTTPHeaders({ 'X-Forwarded-For': '198.51.100.42' });
  await login(page, e2eProfiles.studentRateLimit);
  let responseStatus = 0;
  for (let attempt = 0; attempt < 35 && responseStatus !== 429; attempt++) {
    const response = await page.context().request.get(`${appOrigin}/api/challenges/${e2eIds.mentorProblemShareCode}`, {
      headers: { 'X-Forwarded-For': '198.51.100.42' },
    });
    responseStatus = response.status();
  }
  expect(responseStatus).toBe(429);
  await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
  await expect(page.getByText('Too many attempts. Try again shortly.', { exact: true })).toBeVisible();
  await capture(page, 'challenge-rate-limited');
});

test('mentor owner challenge preview screenshot', async ({ page }) => {
  await desktop(page);
  const db = await database();
  await login(page, e2eProfiles.mentor);

  await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
  await expect(page.getByRole('heading', { name: 'E2E Add Two Numbers', exact: true })).toBeVisible();
  const previewBanner = page.getByRole('status', { name: 'Student challenge preview', exact: true });
  await expect(previewBanner).toBeVisible();
  await expect(previewBanner).toContainText('Preview as student');
  await expect(previewBanner.getByRole('link', { name: 'Back to problem', exact: true })).toHaveAttribute('href', `/problem-statements#problem-${e2eIds.mentorProblem}`);
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
  const mentor = await db.collection('users').findOne({ profileId: e2eProfiles.mentor }, { projection: { _id: 1 } });
  expect(mentor?._id).toBeTruthy();
  const ownerUnlocks = await db.collection('problemunlocks').countDocuments({
    userId: mentor!._id,
    problemId: new mongoose.Types.ObjectId(e2eIds.mentorProblem),
  });
  expect(ownerUnlocks).toBe(0);
  await capture(page, 'challenge-owner-preview');
});

test('student Notes rich editor and mocked dictation screenshots', async ({ page }) => {
  await desktop(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
    } });
    class FakeRecorder {
      state = 'inactive'; mimeType = 'audio/webm';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() { this.state = 'recording'; setTimeout(() => this.ondataavailable?.({ data: new Blob(['screenshot-audio'], { type: this.mimeType }) }), 0); }
      stop() { this.state = 'inactive'; setTimeout(() => this.onstop?.(), 0); }
    }
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: FakeRecorder });
    class FakeAudioContext {
      async decodeAudioData() { return { numberOfChannels: 1, sampleRate: 16_000, getChannelData: () => new Float32Array([0, 0, 0, 0]) }; }
      async close() {}
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: FakeAudioContext });
  });
  await page.route('**/api/notes/transcribe', async (route) => {
    expect(await route.request().headerValue('content-type')).toContain('multipart/form-data');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ transcript: 'Dictated class notes for TACET.' }) });
  });
  await login(page, e2eProfiles.student, '/notes');
  await expect(page.getByRole('button', { name: 'New note', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Note title' }).fill('TACET Notes Screenshot');
  const editor = page.getByRole('textbox', { name: 'Note content' });
  await expect(editor).toBeVisible();
  await editor.fill('Rich notes with editable text, highlights, and dictation.');
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });
  await capture(page, 'notes-rich-editor-dictation-control');
  await page.getByRole('button', { name: 'Start dictation' }).click();
  await expect(page.getByRole('button', { name: 'Stop dictation' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await expect(editor).toContainText('Dictated class notes for TACET.');
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });
  await capture(page, 'notes-dictation-transcribed');
});
