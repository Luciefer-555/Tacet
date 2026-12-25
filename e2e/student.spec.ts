import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import type { Page } from '@playwright/test';
import { appOrigin } from './env';
import { e2eIds, e2ePassword, e2eProfiles } from './support/accounts';
import { expect, shot, test, writeFindings } from './support/fixtures';
import { resetAndSeedE2eDatabase, resetChallengeLookupLimits } from './support/seed';

const testMongoUriEnv = 'E2E_TEST_MONGODB_URI';
let testConnection: Connection | undefined;

test.describe('student journeys', () => {
  test.use({ journeyRole: 'student' });

  test.beforeAll(async () => {
    const testMongoUri = process.env[testMongoUriEnv];
    if (!testMongoUri) throw new Error('Global setup did not provide the isolated E2E MongoDB URI.');
    const databaseName = decodeURIComponent(new URL(testMongoUri).pathname.replace(/^\//, ''));
    if (!/test/i.test(databaseName)) throw new Error(`Refusing non-test database name: ${databaseName}`);

    testConnection = await mongoose.createConnection(testMongoUri).asPromise();
    await resetAndSeedE2eDatabase(testConnection);
    const user = await testConnection.collection('users').findOne({ profileId: e2eProfiles.student });
    assert.ok(user, 'Global setup must seed the student account.');
  });

  // Every test starts with the full share-code lookup budget; see
  // resetChallengeLookupLimits for why this is not optional.
  test.beforeEach(async () => {
    if (testConnection) await resetChallengeLookupLimits(testConnection);
  });

  test.afterAll(async () => {
    await testConnection?.close();
    await writeFindings('student');
  });

  test('student signup logs in and lands on the dashboard', async ({ page }) => {
    await page.goto('/signup');
    await shot(page, 'student', 'signup-page-arrival');

    const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
    const password = 'student-journey-password-123';
    await page.locator('#fullName').fill(`Student Journey ${suffix}`);
    await page.locator('#email').fill(`student-journey-${suffix}@university.edu`);
    await page.locator('#phone').fill(`+1 555 123-${Math.floor(1000 + Math.random() * 9000)}`);
    await page.locator('#dateOfBirth').fill('2000-01-01');
    await page.locator('#password').fill(password);
    await page.locator('#confirmPassword').fill(password);
    await page.locator('#collegeName').fill('E2E Test College');
    await page.locator('#collegeId').fill('E2E_TEST_COLLEGE');
    await shot(page, 'student', 'signup-form-before-submit');

    const registrationResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/user/register') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Create Account', exact: true }).click();
    const response = await registrationResponse;
    console.info(`[student signup] POST /api/user/register -> HTTP ${response.status()}`);
    if (response.status() !== 200) {
      const responseBody = await response.text();
      console.error(`[student signup] registration response body: ${responseBody}`);
      await test.info().attach(`student-registration-error-${suffix}.txt`, {
        body: Buffer.from(responseBody),
        contentType: response.headers()['content-type'] ?? 'text/plain',
      });
    }
    expect(response.status()).toBe(200);
    const registrationBody = await response.json();
    const profileId = registrationBody.user.profileId as string;

    await expect(page.getByRole('heading', { name: 'Account created', exact: true })).toBeVisible();
    expect(profileId).toMatch(/^tacet@[A-Z]{3}\d{3}$/);
    await expect(page.getByText(profileId, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
    await expect(page.getByText('You’ll need this Profile ID to log in.', { exact: true })).toBeVisible();
    await shot(page, 'student', 'signup-account-created-profile-id');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page).toHaveURL(new URL('/', appOrigin).toString());
    await expect(page.getByRole('button', { name: 'skip', exact: true })).toBeVisible();
    await shot(page, 'student', 'signup-result-home-splash');
    await page.getByRole('button', { name: 'skip', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Dashboard', exact: true })).toBeVisible();
    await shot(page, 'student', 'signup-result-dashboard');
    const verificationBanner = page.getByRole('region', { name: 'Email verification' });
    await expect(verificationBanner.getByText('Verify your email', { exact: true })).toBeVisible();
    await expect(verificationBanner.getByRole('button', { name: 'Resend verification email', exact: true })).toBeVisible();
    await shot(page, 'student', 'signup-dashboard-email-verification-banner');

    const meResponse = await page.context().request.get(`${appOrigin}/api/user/me`);
    if (meResponse.status() !== 200) {
      const responseBody = await meResponse.text();
      console.error(`[student signup] GET /api/user/me -> HTTP ${meResponse.status()}: ${responseBody}`);
      await test.info().attach(`student-session-error-${suffix}.txt`, {
        body: Buffer.from(responseBody),
        contentType: meResponse.headers()['content-type'] ?? 'text/plain',
      });
    }
    expect(meResponse.status()).toBe(200);
    const meBody = await meResponse.json();
    expect(meBody.user.role).toBe('student');
    expect(meBody.user.emailVerified).toBe(false);
    console.info(`[student signup] GET /api/user/me -> HTTP ${meResponse.status()}, role=${meBody.user.role}`);

    const gatedRecovery = await page.context().request.post(`${appOrigin}/api/user/forgot-password`, {
      data: { email: `student-journey-${suffix}@university.edu` },
    });
    expect(gatedRecovery.status()).toBe(403);
    expect((await gatedRecovery.json()).code).toBe('EMAIL_VERIFICATION_REQUIRED');
  });

  test('verified student no longer sees the email verification banner', async ({ page }) => {
    const users = testConnection!.collection('users');
    const userFilter = { profileId: e2eProfiles.student };
    await users.updateOne(userFilter, { $set: { emailVerified: false } });
    try {
      await loginThroughForm(page);
      const banner = page.getByRole('region', { name: 'Email verification' });
      await expect(banner).toBeVisible();
      await users.updateOne(userFilter, { $set: { emailVerified: true } });
      await page.reload();
      await expect(banner).toHaveCount(0);
      const me = await page.context().request.get(`${appOrigin}/api/user/me`);
      expect(me.status()).toBe(200);
      expect((await me.json()).user.emailVerified).toBe(true);
    } finally {
      await users.updateOne(userFilter, { $set: { emailVerified: true } });
    }
  });

  test('@smoke share code is required to open a restricted mentor problem by ID', async ({ page }) => {
    await loginThroughForm(page);

    await page.getByRole('button', { name: 'Problem Statements', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Available Problems', exact: true })).toBeVisible();
    await shot(page, 'student', 'problem-statements-arrival');

    const problemIdInput = page.locator('#problemId');
    const deniedProblemResponse = page.waitForResponse((response) =>
      response.url().endsWith(`/api/problems/${e2eIds.mentorProblem}`) && response.request().method() === 'GET',
    );
    await problemIdInput.fill(e2eIds.mentorProblem);
    expect((await deniedProblemResponse).status()).toBe(404);
    await expect(page.getByText('Coding problem — PYTHON', { exact: true })).toHaveCount(0);
    await shot(page, 'student', 'mentor-problem-id-denied-without-unlock');

    // The share-code lookup creates the explicit unlock required for a restricted mentor challenge.
    await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
    await expect(page.getByRole('heading', { name: 'E2E Add Two Numbers', exact: true })).toBeVisible();
    await shot(page, 'student', 'mentor-problem-opened-by-share-code');
    await page.goto('/problem-statements');
    await page.locator('#problemId').fill(e2eIds.mentorProblem);
    await expect(page.getByText('Coding problem — PYTHON', { exact: true })).toBeVisible();
    await shot(page, 'student', 'unlocked-mentor-problem-opened-by-id');

    // CodeMirror's app markup has no accessible name; use its single contenteditable editor.
    const codeEditor = page.locator('.cm-content[contenteditable="true"]');
    await codeEditor.fill('a, b = map(int, input().split())\nprint(a + b)');
    await shot(page, 'student', 'coding-solution-before-run');

    await page.getByRole('button', { name: 'Run Code (Visible Cases)', exact: true }).click();
    await expect(page.getByText('Run complete: 1/1 visible test cases passed.', { exact: true })).toBeVisible();
    await expect(page.getByText('Test 1 — Passed ✓', { exact: true })).toBeVisible();
    const actualOutput = page
      .getByText('Test 1 — Passed ✓', { exact: true })
      .locator('xpath=../..')
      .locator('div.grid.grid-cols-3 > div')
      .nth(2)
      .locator('pre');
    await expect(actualOutput).toHaveText('3');
    await shot(page, 'student', 'coding-run-success');

    const submissionResponsePromise = page.waitForResponse((response) =>
      response.url().endsWith('/api/submissions/create') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Submit Solution', exact: true }).click();
    await shot(page, 'student', 'submission-immediately-after-click');
    const submissionResponse = await submissionResponsePromise;
    expect(submissionResponse.status()).toBe(201);
    const submissionBody = await submissionResponse.json();
    expect(submissionBody.correctnessGatePassed).toBe(true);
    const successMessage = `All ${submissionBody.totalCases} test cases passed! Attempt ${submissionBody.attemptNo} of ${submissionBody.maxAttempts}; your best attempt counts.`;
    await expect(page.locator('form p.rounded-xl.border').filter({ hasText: successMessage })).toHaveText(successMessage);
    await shot(page, 'student', 'submission-response-rendered');
    const inlineStatusText = await page.locator('form p.rounded-xl.border').allTextContents();
    const roleStatusText = await page.getByRole('status').allTextContents();
    const alertText = await page.getByRole('alert').allTextContents();
    console.info(`[submission UI] inline status=${JSON.stringify(inlineStatusText)}; role=status=${JSON.stringify(roleStatusText)}; role=alert=${JSON.stringify(alertText)}`);
    const mySubmissions = page.getByRole('heading', { name: 'My Submissions', exact: true }).locator('xpath=../../..');
    await expect(mySubmissions.getByText('E2E Add Two Numbers', { exact: true })).toBeVisible();
    await shot(page, 'student', 'submission-visible-under-my-submissions');

    await page.goto('/problem-statements');
    await page.locator('#problemId').fill(e2eIds.publicDatabaseProblem);
    await expect(page.getByText(/Database Query —/)).toBeVisible();
    await shot(page, 'student', 'seeded-public-database-problem-open');
  });

  test('student opens a shared coding challenge, sees enabled language, runs and submits', async ({ page }) => {
    await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fchallenge%2FE2ESHARE/i);
    await loginThroughForm(page, e2eProfiles.studentB, false);
    await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorProblemShareCode}`));
    await expect(page.getByRole('heading', { name: 'E2E Add Two Numbers', exact: true })).toBeVisible();
    await expect(page.getByLabel('Language')).toHaveValue('python');
    await expect(page.getByLabel('Language').locator('option')).toHaveCount(1);
    const codeEditor = page.locator('.cm-content[contenteditable="true"]').first();
    await codeEditor.fill('a, b = map(int, input().split())\nprint(a + b)');
    const runResponsePromise = page.waitForResponse((response) => response.url().endsWith('/api/submissions/run') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Run', exact: true }).first().click();
    const runResponse = await runResponsePromise;
    expect(runResponse.status()).toBe(200);
    await expect(page.getByText('Passed', { exact: true }).first()).toBeVisible();
    const submitResponsePromise = page.waitForResponse((response) => response.url().endsWith('/api/submissions/create') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Submit', exact: true }).first().click();
    expect((await submitResponsePromise).status()).toBe(201);
    await expect(page.getByText(/^Submission received./)).toBeVisible();
    await shot(page, 'student', 'share-code-challenge-submitted');
    await page.goto('/problem-statements');
    await page.locator('#open-challenge-code').fill(e2eIds.mentorProblemShareCode.toLowerCase());
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorProblemShareCode}`));
    await expect(page.getByRole('heading', { name: 'E2E Add Two Numbers', exact: true })).toBeVisible();
  });

  test('the quiz opens after ranking, asks what the code did, and is shown to the mentor as a note', async ({ page, browser }) => {
    assert.ok(testConnection);
    const problemId = new mongoose.Types.ObjectId(e2eIds.mentorProblem);
    const student = await testConnection.collection('users').findOne({ profileId: e2eProfiles.studentB });
    const submissions = testConnection.collection('submissions');
    const filter = { problemId, studentId: student!._id };
    const code = 'a, b = map(int, input().split())\nprint(a + b)';
    await submissions.updateOne(filter, { $set: { code, language: 'python', correctnessScore: 1, status: 'submitted', rankingStatus: 'queued', submittedAt: new Date() } }, { upsert: true });

    await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
    await loginThroughForm(page, e2eProfiles.studentB, false);
    const openPanel = async () => {
      await page.getByRole('button', { name: /submissions/i }).or(page.getByRole('tab', { name: /submissions/i })).first().click();
      return page.getByRole('region', { name: 'Explain your code' });
    };
    let panel = await openPanel();
    await expect(panel).toContainText('This opens after your submission has been graded and ranked.');

    await submissions.updateOne(filter, { $set: { status: 'scored', rankingStatus: 'ranked', aiScore: 72 } });
    await page.reload();
    panel = await openPanel();
    await expect(panel).toContainText('Optional. Skipping it does not count against you.');
    const explanation = 'The program reads two numbers, a and b, from one line and prints their sum.';
    await panel.getByRole('textbox', { name: 'Your explanation' }).fill(explanation);
    await shot(page, 'student', 'quiz-explanation');
    const explained = page.waitForResponse((response) => response.url().includes('/api/explain/') && response.request().method() === 'POST');
    await panel.getByRole('button', { name: 'Send and get my questions', exact: true }).click();
    const reply = await (await explained).text();
    expect(reply).not.toMatch(/"(key|proof|rating|claim)"/);

    const first = panel.locator('fieldset').first();
    await expect(first).toContainText('What does your program give for this input?');
    await first.getByRole('radio', { name: '3', exact: true }).check();
    await shot(page, 'student', 'quiz-questions');
    await panel.getByRole('button', { name: /^Send my answers/ }).click();
    await expect(panel.getByRole('status')).toContainText('Sent.');
    const after = await submissions.findOne(filter);
    expect([after!.aiScore, after!.correctnessScore, after!.status]).toEqual([72, 1, 'scored']);
    await page.goto('/problem-statements');
    await page.locator('#problemId').fill(e2eIds.mentorProblem);
    await expect(page.getByRole('region', { name: 'Explain your code' }), 'the other place a student submits from').toContainText('Sent.');

    const mentorContext = await browser.newContext();
    try {
      const mentor = await mentorContext.newPage();
      await mentor.goto(new URL('/login', appOrigin).toString());
      await loginThroughForm(mentor, e2eProfiles.mentor, false);
      const detail = await mentor.request.get(new URL(`/api/submissions/for-problem/${e2eIds.mentorProblem}/${after!._id}`, appOrigin).toString());
      const { quiz } = (await detail.json()).submission;
      expect(quiz.explanation).toBe(explanation);
      expect(quiz.questions[0].correct).toBe(true);
      await mentor.goto(new URL('/problem-statements', appOrigin).toString());
      await mentor.getByRole('button', { name: /Inspect Submissions/ }).first().click();
      await mentor.getByRole('button', { name: 'Details', exact: true }).first().click();
      const note = mentor.getByRole('region', { name: 'Explanation note' });
      await expect(note).toContainText(explanation);
      await expect(note).toContainText('It does not change the rank, the band or the score.');
      await note.scrollIntoViewIfNeeded();
      await shot(mentor, 'student', 'quiz-note-for-mentor');
    } finally {
      await mentorContext.close();
    }
  });

  test('leaving the page and pasting are noted and block nothing; the assistant shows only when it is on', async ({ page }) => {
    assert.ok(testConnection);
    const problemFilter = { _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) };
    const integrityCall = () => page.waitForResponse((response) => response.url().endsWith(`/api/integrity/${e2eIds.mentorProblem}`));
    const assistant = page.getByRole('region', { name: 'AI assistant' });
    try {
      await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
      await loginThroughForm(page, e2eProfiles.studentB, false);
      const codeEditor = page.locator('.cm-content[contenteditable="true"]').first();
      await expect(codeEditor).toBeVisible();
      await expect(assistant).toHaveCount(0);

      const left = integrityCall();
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('blur')); });
      expect((await left).status()).toBe(200);
      const warning = page.getByRole('status').filter({ hasText: 'You left this page.' });
      await expect(warning).toBeVisible();
      await warning.getByRole('button', { name: 'OK', exact: true }).click();
      await expect(warning).toHaveCount(0);

      const pasted = `# ${'pasted '.repeat(40)}`;
      const paste = integrityCall();
      await codeEditor.evaluate((element, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', text);
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      }, pasted);
      expect((await paste).request().postDataJSON(), 'only the kind of event leaves the browser').toEqual({ type: 'large_paste' });
      await expect(codeEditor, 'the paste goes through').toContainText('pasted pasted');

      const submitted = page.waitForResponse((response) => response.url().endsWith('/api/submissions/create') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Submit', exact: true }).first().click();
      expect((await submitted).status()).toBe(201);

      await testConnection.collection('problems').updateOne(problemFilter, { $set: { templateKind: 'debugging', aiRound: { enabled: true } } });
      await page.reload();
      await expect(assistant).toBeVisible();
      await shot(page, 'student', 'assistant-beside-the-editor');
    } finally {
      await testConnection.collection('problems').updateOne(problemFilter, { $unset: { templateKind: 1, aiRound: 1 } });
    }
  });

  test('mobile language picker sends the selected language to Run', async ({ page }) => {
    assert.ok(testConnection);
    const problemFilter = { _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) };
    await testConnection.collection('problems').updateOne(problemFilter, { $set: { enabledLanguages: ['python', 'java'] } });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
      await loginThroughForm(page, e2eProfiles.studentB, false);
      await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorProblemShareCode}`));
      await page.getByRole('navigation', { name: 'Challenge sections', exact: true }).getByRole('button', { name: 'Editor', exact: true }).click();
      const picker = page.getByLabel('Language');
      await picker.selectOption({ label: 'JAVA' });
      await expect(picker).toHaveValue('java');
      const runRequest = page.waitForRequest((request) => request.url().endsWith('/api/submissions/run') && request.method() === 'POST');
      await page.getByRole('button', { name: 'Run', exact: true }).click();
      expect((await runRequest).postDataJSON().language).toBe('java');
    } finally {
      await testConnection.collection('problems').updateOne(problemFilter, { $set: { enabledLanguages: ['python'] } });
    }
  });

  test('test-case panel lists sample cases, custom input is opt-in, and C++ is highlighted', async ({ page }) => {
    assert.ok(testConnection);
    const problemFilter = { _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) };
    await testConnection.collection('problems').updateOne(problemFilter, { $set: { enabledLanguages: ['python', 'cpp'] } });
    try {
      await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
      await loginThroughForm(page, e2eProfiles.student, false); // studentB is near the e2e challenge-lookup limit
      await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorProblemShareCode}`));
      const panel = page.getByRole('region', { name: 'Test cases' });
      await expect(panel.getByRole('button', { name: 'Case 1', exact: true })).toBeVisible();
      await expect(panel.getByLabel('Sample input')).toHaveText('1 2');
      await expect(panel.getByLabel('Expected output')).toHaveText('3');

      const sampleRun = page.waitForRequest((request) => request.url().endsWith('/api/submissions/run') && request.method() === 'POST');
      await page.getByRole('button', { name: 'Run', exact: true }).first().click();
      expect((await sampleRun).postDataJSON().customInput).toBeUndefined();

      await page.getByRole('tab', { name: 'Test Case', exact: true }).click();
      await page.getByLabel('Use custom input').check();
      await page.getByLabel('Custom input', { exact: true }).fill('7 8');
      const customRun = page.waitForRequest((request) => request.url().endsWith('/api/submissions/run') && request.method() === 'POST');
      await page.getByRole('button', { name: 'Run', exact: true }).first().click();
      expect((await customRun).postDataJSON().customInput).toBe('7 8');

      await page.getByLabel('Language').selectOption({ label: 'CPP' });
      await expect(page.locator('.cm-content').first()).toHaveAttribute('data-language', 'cpp');
    } finally {
      await testConnection.collection('problems').updateOne(problemFilter, { $set: { enabledLanguages: ['python'] } });
    }
  });

  test('run results show the sandbox verdict with time in seconds and memory in KB', async ({ page }) => {
    await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
    await loginThroughForm(page, e2eProfiles.student, false); // studentB is near the e2e challenge-lookup limit
    await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorProblemShareCode}`));
    // The e2e code runner always succeeds, so this replays a sandbox time-out from the run API.
    await page.route('**/api/submissions/run', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, results: [{ input: '1 2', expectedOutput: '3', actualOutput: '', stderr: '', passed: false, verdict: 'time_limit_exceeded', time: 2.1, memory: 1024 }] }),
    }));
    await page.getByRole('button', { name: 'Run', exact: true }).first().click();
    await expect(page.getByText('Time limit exceeded', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Time: 2.1 s · Memory: 1024 KB').first()).toBeVisible();
    await page.unroute('**/api/submissions/run');
  });

  test('a closed challenge says so and refuses Run', async ({ page }) => {
    assert.ok(testConnection);
    const problemFilter = { _id: new mongoose.Types.ObjectId(e2eIds.mentorProblem) };
    await testConnection.collection('problems').updateOne(problemFilter, { $set: { closesAt: new Date(Date.now() - 5 * 60 * 1000) } });
    try {
      await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
      await loginThroughForm(page, e2eProfiles.student, false); // studentB is near the e2e challenge-lookup limit
      await expect(page.getByText(/^This challenge closed at .+. Run and Submit are no longer available.$/)).toBeVisible();
      await page.getByRole('button', { name: 'Run', exact: true }).first().click();
      await expect(page.getByText('This challenge has closed and no longer accepts runs or submissions.').first()).toBeVisible();
    } finally {
      await testConnection.collection('problems').updateOne(problemFilter, { $unset: { closesAt: '' } });
    }
  });

  test('student opens a shared SQL challenge, runs the query and submits it', async ({ page }) => {
    await page.goto(`/challenge/${e2eIds.mentorSqlChallengeShareCode}`);
    await loginThroughForm(page, e2eProfiles.student, false);
    await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorSqlChallengeShareCode}`));
    await expect(page.getByRole('heading', { name: 'E2E Mentor SQL Challenge', exact: true })).toBeVisible();
    await expect(page.getByText('Return the role of user 1.')).toBeVisible();
    const editor = page.locator('.cm-content[contenteditable="true"]').first();
    await editor.fill('SELECT role FROM users WHERE id = 1;');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByRole('cell', { name: 'engineer' })).toBeVisible();
    const submitted = page.waitForResponse((response) => response.url().endsWith('/api/db-submissions/create') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    expect((await submitted).status()).toBe(201);
    await expect(page.getByText('Your query matches the expected result.')).toBeVisible();
    await shot(page, 'student', 'shared-sql-challenge-submitted');
  });

  test('closed SQL share challenge refuses submission', async ({ page }) => {
    assert.ok(testConnection);
    const problemId = new mongoose.Types.ObjectId();
    const mentor = await testConnection.collection('users').findOne({ profileId: e2eProfiles.mentor });
    assert.ok(mentor, 'the seeded mentor must own the scheduled SQL challenge');
    const shareCode = 'E2ECSX22';
    await testConnection.collection('dbproblems').insertOne({
      _id: problemId,
      title: 'E2E Closed SQL Challenge',
      description: 'This SQL challenge has already closed.',
      difficulty: 'Easy',
      dbType: 'sql',
      schemaDefinition: 'CREATE TABLE users (id INT); INSERT INTO users VALUES (1);',
      referenceQuery: 'SELECT id FROM users;',
      expectedResult: [{ id: 1 }],
      resultComparisonMode: 'unordered',
      status: 'open',
      postedBy: mentor._id,
      postedByRole: 'mentor',
      problemType: 'mentor_challenge',
      collegeId: 'E2E_TEST_COLLEGE',
      shareCode,
      closesAt: new Date(Date.now() - 5 * 60 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await page.goto(`/challenge/${shareCode}`);
      await loginThroughForm(page, e2eProfiles.student, false);
      await expect(page).toHaveURL(new RegExp(`/challenge/${shareCode}`));
      await expect(page.getByRole('heading', { name: 'E2E Closed SQL Challenge', exact: true })).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'This challenge closed' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();

      const submitResponsePromise = page.waitForResponse((response) =>
        response.url().endsWith('/api/db-submissions/create') && response.request().method() === 'POST',
      );
      await page.evaluate(async (id) => fetch('/api/db-submissions/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemId: id, query: 'SELECT 1;' }),
      }), problemId.toString());
      const submitResponse = await submitResponsePromise;
      expect(submitResponse.status()).toBe(403);
      expect((await submitResponse.json()).code).toBe('CHALLENGE_CLOSED');
      expect(await testConnection.collection('dbsubmissions').countDocuments({ problemId })).toBe(0);
    } finally {
      await testConnection.collection('dbproblems').deleteOne({ _id: problemId });
    }
  });

  test('student opens a shared Mongo challenge, unlocks it, submits a query and sees the result', async ({ page }) => {
    await page.goto(`/challenge/${e2eIds.mentorMongoChallengeShareCode}`);
    await loginThroughForm(page, e2eProfiles.studentRateLimit, false);
    await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorMongoChallengeShareCode}`));
    await expect(page.getByRole('heading', { name: 'E2E Mentor Mongo Challenge', exact: true })).toBeVisible();

    const student = await testConnection!.collection('users').findOne({ profileId: e2eProfiles.studentRateLimit });
    assert.ok(student, 'the rate-limit-isolated e2e student fixture must exist');
    const unlocked = await testConnection!.collection('problemunlocks').countDocuments({
      userId: student._id,
      problemId: new mongoose.Types.ObjectId(e2eIds.mentorMongoChallenge),
      shareCode: e2eIds.mentorMongoChallengeShareCode,
    });
    expect(unlocked).toBe(1);

    const editor = page.locator('.cm-content[contenteditable="true"]').first();
    await editor.fill('{"role":"engineer"}');
    const runResponsePromise = page.waitForResponse((response) =>
      response.url().endsWith(`/api/db-problems/${e2eIds.mentorMongoChallenge}/mongo-preview`) &&
      response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const runResponse = await runResponsePromise;
    expect(runResponse.status()).toBe(200);
    await expect(page.getByRole('cell', { name: 'engineer', exact: true }).first()).toBeVisible();

    const submitResponsePromise = page.waitForResponse((response) =>
      response.url().endsWith('/api/db-submissions/create') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    const submitResponse = await submitResponsePromise;
    expect(submitResponse.status()).toBe(201);
    const submitBody = await submitResponse.json();
    expect(submitBody.submission.passed).toBe(true);
    await expect(page.getByText('Your query matches the expected result.', { exact: true })).toBeVisible();
    await shot(page, 'student', 'shared-mongo-challenge-submitted');
  });

  test('timed shared challenge shows the server-backed countdown', async ({ page }) => {
    assert.ok(testConnection);
    const problemId = new mongoose.Types.ObjectId(e2eIds.mentorProblem);
    await testConnection.collection('problems').updateOne({ _id: problemId }, { $set: { timeLimit: 30 } });
    try {
      await page.goto(`/challenge/${e2eIds.mentorProblemShareCode}`);
      await loginThroughForm(page, e2eProfiles.studentB, false);
      await expect(page).toHaveURL(new RegExp(`/challenge/${e2eIds.mentorProblemShareCode}`));
      await expect(page.getByText('Time Remaining:', { exact: true })).toBeVisible();
      // The statement is withheld until the clock runs, then the workspace loads it.
      await expect(page.getByRole('heading', { name: 'E2E Add Two Numbers', exact: true }).first()).toBeVisible();
      await expect(page.getByLabel('Sample input')).toHaveText('1 2');
      await expect.poll(() => testConnection!.collection('testsessions').countDocuments({ problemId })).toBe(1);
    } finally {
      await testConnection.collection('problems').updateOne({ _id: problemId }, { $unset: { timeLimit: '' } });
      await testConnection.collection('testsessions').deleteMany({ problemId });
    }
  });

test('student edits profile and logs out', async ({ page }) => {
    await loginThroughForm(page);
    await page.getByRole('banner').getByRole('button').filter({ hasText: 'E2E student' }).click();
    await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
    await shot(page, 'student', 'profile-menu-open');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your Profile', exact: true })).toBeVisible();
    await shot(page, 'student', 'profile-page-arrival');

    const updatedName = `E2E Student Updated ${randomUUID().slice(0, 6)}`;
    await page.locator('#username').fill(updatedName);
    await shot(page, 'student', 'profile-form-before-submit');
    const profileResponsePromise = page.waitForResponse((response) =>
      response.url().endsWith('/api/user/profile') && response.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    const profileResponse = await profileResponsePromise;
    expect(profileResponse.status()).toBe(200);
    await expect(page.getByText('Profile saved successfully.', { exact: true })).toBeVisible();
    await shot(page, 'student', 'profile-saved');

    await page.getByRole('banner').getByRole('button').filter({ hasText: updatedName }).click();
    await shot(page, 'student', 'logout-menu-open');
    await page.getByRole('button', { name: 'Log Out', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Log In', exact: true })).toBeVisible();
    const meResponse = await page.context().request.get(`${appOrigin}/api/user/me`);
    expect(meResponse.status()).toBe(401);
    await shot(page, 'student', 'logged-out-home');
  });

  test('the skill profile renders on a phone, private, with no score until there is evidence', async ({ page }) => {
    await loginThroughForm(page);
    // A phone, because that is where a student reads this.
    await page.setViewportSize({ width: 390, height: 844 });

    const profileResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/user/skill-profile') && response.request().method() === 'GET',
    );
    await page.goto(`${appOrigin}/portfolio`);
    expect((await profileResponse).status()).toBe(200);

    await expect(page.getByRole('heading', { name: 'Skill profile', exact: true })).toBeVisible();
    await expect(page.getByText('Built only from graded work on TACET', { exact: false })).toBeVisible();

    // MongoDB: an axis this suite never gives work to, whichever order the
    // tests run in, so it must read as missing evidence and not as a low score.
    const mongoAxis = page.getByRole('button', { name: /^MongoDB/ });
    await expect(mongoAxis).toBeVisible();
    await expect(mongoAxis.getByText('Not enough data yet', { exact: false })).toBeVisible();
    await expect(page.getByText('Your profile is private unless you turn it on', { exact: false })).toBeVisible();

    // Every axis opens to the work behind it, even when that work is empty.
    await mongoAxis.click();
    await expect(page.getByText('No graded work on this axis yet', { exact: false })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Hide this axis from companies' })).toBeVisible();

    // Nothing overflows the phone's width.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await shot(page, 'student', 'skill-profile-phone');
  });

  test('student sees student surfaces and is denied mentor and hiring-manager APIs', async ({ page }) => {
    await loginThroughForm(page);
    await page.getByRole('button', { name: 'Problem Statements', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Available Problems', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Submit a Solution', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Add Challenge|Add Problem/ })).toHaveCount(0);
    await shot(page, 'student', 'student-problem-statements-role-view');

    for (const [role, path] of [['mentor', '/api/stats/mentor'], ['hiring-manager', '/api/company/me']] as const) {
      const response = await page.context().request.get(`${appOrigin}${path}`);
      expect(response.status(), `${path} must be role protected`).toBe(403);
      console.info(`[student access] GET ${path} -> HTTP ${response.status()}`);
      await shot(page, 'student', `${role}-surface-denied`);
    }
  });
});

async function loginThroughForm(page: Page, profileId: string = e2eProfiles.student, navigate = true): Promise<void> {
  if (navigate) await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome Back', exact: true })).toBeVisible();
  await shot(page, 'student', 'login-page-arrival');
  await page.locator('#profileId').fill(profileId);
  await page.locator('#password').fill(e2ePassword);
  await shot(page, 'student', 'login-form-before-submit');

  const loginResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/login') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  const loginResponse = await loginResponsePromise;
  expect(loginResponse.status()).toBe(200);
  const meResponse = await page.context().request.get(`${appOrigin}/api/user/me`);
  expect(meResponse.status()).toBe(200);

  const splash = page.getByRole('button', { name: 'skip', exact: true });
  const dashboard = page.getByRole('button', { name: 'Dashboard', exact: true });
  const challengeHeading = page.locator('main h1').first();
  await expect.poll(async () => {
    if (await splash.isVisible().catch(() => false)) return 'splash';
    if (await dashboard.isVisible().catch(() => false)) return 'dashboard';
    if (/\/challenge\/[A-Z0-9]{8}$/i.test(new URL(page.url()).pathname) && await challengeHeading.isVisible().catch(() => false)) return 'challenge';
    return 'pending';
  }).not.toBe('pending');

  if (await splash.isVisible().catch(() => false)) {
    await shot(page, 'student', 'dashboard-splash-arrival');
    await splash.click();
    await expect(dashboard).toBeVisible();
  }
  if (await dashboard.isVisible().catch(() => false)) await shot(page, 'student', 'dashboard-arrival');
}
