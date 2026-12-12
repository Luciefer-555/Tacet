import mongoose, { type Connection } from 'mongoose';
import { test, expect } from '@playwright/test';
import { e2ePassword, e2eProfiles } from './support/accounts';
import { resetAndSeedE2eDatabase, resetChallengeLookupLimits } from './support/seed';

let connection: Connection;
test.beforeAll(async () => {
  const uri = process.env.E2E_TEST_MONGODB_URI;
  if (!uri || !/test/i.test(new URL(uri).pathname)) throw new Error('An isolated test database is required.');
  connection = await mongoose.createConnection(uri).asPromise();
  await resetAndSeedE2eDatabase(connection);
});
test.afterAll(async () => { await connection?.close(); });

for (const practice of [false, true]) {
  test(`${practice ? 'practice' : 'mentor'} stages unlock, carry code, isolate drafts, and survive reload`, async ({ page }) => {
    const lockedMarker = 'E2E_LOCKED_STAGE_2_SENTINEL_Q7Z9';
    const responses: string[] = [];
    page.on('response', async response => {
      if (!response.url().includes('/api/')) return;
      try { responses.push(await response.text()); } catch { /* navigation can close a response */ }
    });
    await resetChallengeLookupLimits(connection);
    const owner = await connection.collection('users').findOne({ profileId: e2eProfiles.mentor });
    const id = new mongoose.Types.ObjectId();
    await connection.collection('problems').insertOne({
      _id: id, title: 'Staged browser fixture', description: 'Overview', difficulty: 'Easy', status: 'open',
      problemFormat: 'coding', gradingMode: 'stdin_stdout', language: 'python', enabledLanguages: ['python'], maxAttempts: 3,
      visibility: practice ? 'open' : 'restricted', problemType: practice ? 'company' : 'mentor_challenge',
      postedBy: owner!._id, postedByRole: practice ? 'hiring_manager' : 'mentor',
      ...(practice ? {} : { shareCode: 'STAGE234', collegeId: 'E2E_TEST_COLLEGE' }),
      stages: ['Tokenize', 'Count pairs', 'Predict'].map((title, index) => ({
        title, description: index === 1 ? lockedMarker : `Instructions for ${title}.`, starterCode: { python: index === 2 ? '# independent stage' : '# first starter' },
        independent: index === 2, unlockThreshold: 1,
        testCases: [{ input: '1 2', expectedOutput: '3', hidden: false }, { input: '2 1', expectedOutput: '3', hidden: true }],
      })),
    });
    await page.goto('/login');
    await page.locator('#profileId').fill(e2eProfiles.student);
    await page.locator('#password').fill(e2ePassword);
    const loggedIn = page.waitForResponse(response => response.url().endsWith('/api/user/login') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    expect((await loggedIn).status()).toBe(200);
    if (practice) {
      await page.goto('/problem-statements');
      await page.locator('#problemId').fill(String(id));
    } else await page.goto('/challenge/STAGE234');
    const stepper = page.getByRole('navigation', { name: 'Problem stages' });
    await expect(stepper).toBeVisible();
    const second = stepper.getByRole('button', { name: /Stage 2: Count pairs/ });
    await expect(second).toBeDisabled();
    expect(await page.content()).not.toContain(lockedMarker);
    expect(responses.join('\n')).not.toContain(lockedMarker);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(lockedMarker);
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain(lockedMarker);
    const editor = page.locator('.cm-content[contenteditable="true"]').first();
    await editor.fill('print(3) # accepted first');
    const submit = page.getByRole('button', { name: practice ? /Submit/ : 'Submit', exact: !practice }).last();
    const first = page.waitForResponse(response => response.url().endsWith('/api/submissions/create'));
    await submit.click();
    expect((await first).status()).toBe(201);
    await expect(second).toBeEnabled();
    await second.click();
    await expect(editor).toContainText('accepted first');
    await editor.fill('print(3) # accepted second');
    const next = page.waitForResponse(response => response.url().endsWith('/api/submissions/create'));
    await submit.click();
    expect((await next).status()).toBe(201);
    await stepper.getByRole('button', { name: /Stage 3: Predict/ }).click();
    await expect(editor).toContainText('# independent stage');
    if (!practice) {
      await editor.fill('print(3) # draft third');
      await page.waitForTimeout(450);
      await page.reload();
      await stepper.getByRole('button', { name: /Stage 3: Predict/ }).click();
      await expect(editor).toContainText('draft third');
    }
  });
}
