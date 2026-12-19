import mongoose, { type Connection } from 'mongoose';
import type { Page } from '@playwright/test';
import { appOrigin } from './env';
import { e2ePassword, e2eProfiles } from './support/accounts';
import { expect, shot, test, writeFindings } from './support/fixtures';
import { resetAndSeedE2eDatabase } from './support/seed';

/**
 * D-53: ranked results are a draft the student cannot see until the challenge
 * owner clicks Release. The mentor's page also shows a failed ranking with a
 * Retry button, and each row has a Shortlist button.
 *
 * The challenge and the two submissions are seeded straight into the test
 * database (the pilot-flow journey in mentor.spec.ts already covers creating
 * and submitting through the UI); everything after that is clicked in a browser.
 */

const testMongoUriEnv = 'E2E_TEST_MONGODB_URI';
const title = 'E2E Draft Then Release';
let testConnection: Connection | undefined;

async function logIn(page: Page, profileId: string): Promise<void> {
  await page.goto('/login');
  await page.locator('#profileId').fill(profileId);
  await page.locator('#password').fill(e2ePassword);
  const login = page.waitForResponse((response) => response.url().endsWith('/api/user/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  expect((await login).status()).toBe(200);
}

async function seedChallenge(connection: Connection): Promise<string> {
  const users = connection.collection('users');
  const mentor = await users.findOne({ profileId: e2eProfiles.mentor });
  const student = await users.findOne({ profileId: e2eProfiles.student });
  const studentB = await users.findOne({ profileId: e2eProfiles.studentB });
  if (!mentor || !student || !studentB) throw new Error('The seeded accounts are missing.');

  const now = Date.now();
  const { insertedId: problemId } = await connection.collection('problems').insertOne({
    title,
    description: 'Read two integers and print their sum.',
    difficulty: 'Easy',
    status: 'open',
    collegeId: 'E2E_TEST_COLLEGE',
    problemType: 'mentor_challenge',
    problemFormat: 'coding',
    gradingMode: 'stdin_stdout',
    language: 'python',
    enabledLanguages: ['python'],
    shareCode: 'E2EREL01',
    testCases: [{ input: '1 2', expectedOutput: '3', hidden: false }],
    referenceSolution: 'print(3)',
    postedBy: mentor._id,
    postedByRole: 'mentor',
    requiredSkills: [{ name: 'Problem solving', weight: 1 }],
    variants: [{ variantId: 'e2e-release-default', title, description: 'Add two integers.' }],
    // The deadline has passed: this is the state the sweep ranks.
    closesAt: new Date(now - 60 * 60 * 1000),
    createdAt: new Date(now - 24 * 60 * 60 * 1000),
  });

  const submission = (studentId: unknown, minutesAgo: number) => ({
    problemId,
    studentId,
    code: 'a, b = map(int, input().split())\nprint(a + b)',
    language: 'python',
    testResults: [{ input: '1 2', expectedOutput: '3', actualOutput: '3', passed: true, hidden: false }],
    correctnessScore: 1,
    correctnessTier: 4,
    correctnessGatePassed: true,
    status: 'submitted',
    aiScore: null,
    rankingStatus: 'unranked',
    attempts: [],
    submittedAt: new Date(now - minutesAgo * 60 * 1000),
    createdAt: new Date(now - minutesAgo * 60 * 1000),
  });
  await connection.collection('submissions').insertMany([submission(student._id, 120), submission(studentB._id, 90)]);

  // A ranking that already failed once, so the page opens on the failed state.
  await connection.collection('rankjobs').insertOne({
    problemId,
    requestedBy: mentor._id,
    serviceJobId: null,
    status: 'failed',
    snapshot: [],
    rankedCount: 0,
    error: 'Ranking service is unavailable. Try again shortly.',
    createdAt: new Date(now - 30 * 60 * 1000),
    finishedAt: new Date(now - 30 * 60 * 1000),
  });
  return String(problemId);
}

test.describe('ranked results are a draft until the owner releases them', () => {
  test.use({ journeyRole: 'release' });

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
    await writeFindings('release');
  });

  test('mentor retries a failed ranking and sees a draft; the student sees nothing until Release', async ({ page }) => {
    if (!testConnection) throw new Error('No test connection.');
    const problemId = await seedChallenge(testConnection);

    const browser = page.context().browser();
    if (!browser) throw new Error('This journey needs a separate student browser context.');
    const studentContext = await browser.newContext({ baseURL: appOrigin });
    try {
      // 1. The mentor opens the challenge and finds the ranking failed, with a Retry.
      await logIn(page, e2eProfiles.mentor);
      await page.goto('/problem-statements');
      const card = page.getByTestId('mentor-problem-card').filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });
      await card.getByRole('button', { name: /Inspect Submissions/ }).click();
      await expect(page.getByText('2 submission(s)', { exact: true })).toBeVisible();
      const failed = page.getByRole('alert').filter({ hasText: 'Ranking failed' });
      await expect(failed).toContainText('Ranking service is unavailable');
      await expect(page.getByRole('button', { name: 'Release results', exact: true })).toHaveCount(0);
      await shot(page, 'release', 'ranking-failed-with-retry');

      // 2. Retry ranks. The result is a draft, not a release.
      const rankPost = page.waitForResponse((response) => response.url().endsWith(`/api/submissions/rank/${problemId}`) && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Retry ranking', exact: true }).click();
      expect((await rankPost).status()).toBe(202);
      await expect(page.getByText('Ranked 2 submission(s). Scores updated.', { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(failed).toHaveCount(0);
      await expect(page.getByText('Draft: students cannot see these results until you release them.', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Release results', exact: true })).toBeVisible();
      await expect(page.getByText('#1', { exact: true })).toBeVisible();
      await shot(page, 'release', 'draft-ranked-with-release');

      // 3. The student sees their test result and no ranking result.
      const studentPage = await studentContext.newPage();
      await logIn(studentPage, e2eProfiles.student);
      await studentPage.goto('/problem-statements');
      const mine = studentPage.getByRole('heading', { name: 'My Submissions', exact: true }).locator('xpath=../../..');
      await expect(mine.getByText(title, { exact: true })).toBeVisible();
      await expect(mine.getByText(/100% tests/)).toBeVisible();
      await expect(mine.getByText('submitted', { exact: true })).toBeVisible();
      await expect(mine.getByText('scored', { exact: true })).toHaveCount(0);
      await expect(mine.getByText(/AI \d+-\d+/)).toHaveCount(0);
      await shot(studentPage, 'release', 'student-sees-no-result-in-draft');

      // 4. The mentor shortlists the top candidate. Mentors see names already; the button is the
      //    one the company's blind review uses, and the server records it.
      const shortlist = page.waitForResponse((response) => /\/shortlist$/.test(response.url()) && response.request().method() === 'PATCH');
      await page.getByRole('button', { name: 'Shortlist', exact: true }).first().click();
      expect((await shortlist).status()).toBe(200);
      await expect(page.getByRole('button', { name: 'Shortlisted · Remove', exact: true })).toHaveCount(1);

      // 5. The mentor clicks Release once.
      const release = page.waitForResponse((response) => response.url().endsWith(`/api/submissions/rank/${problemId}/release`) && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Release results', exact: true }).click();
      const releaseResponse = await release;
      expect(releaseResponse.status()).toBe(200);
      expect((await releaseResponse.json()).alreadyReleased).toBe(false);
      await expect(page.getByText(/Results released to students/).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Release results', exact: true })).toHaveCount(0);
      await shot(page, 'release', 'released');

      // 6. Now the student sees the result.
      await studentPage.reload();
      const releasedMine = studentPage.getByRole('heading', { name: 'My Submissions', exact: true }).locator('xpath=../../..');
      await expect(releasedMine.getByText('scored', { exact: true })).toBeVisible();
      await expect(releasedMine.getByText(/AI \d+-\d+/)).toBeVisible();
      await shot(studentPage, 'release', 'student-sees-result-after-release');

      // 7. The release is on the record exactly once.
      const audits = await testConnection.collection('approvalaudits').find({ subjectKind: 'challenge' }).toArray();
      expect(audits).toHaveLength(1);
      expect(audits[0].decision).toBe('release_results');
    } finally {
      await studentContext.close();
    }
  });
});
