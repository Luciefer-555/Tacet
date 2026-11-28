import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import mongoose, { type Connection } from 'mongoose';
import { expect, test, type Page } from '@playwright/test';
import { appOrigin } from './env';
import { resetAndSeedE2eDatabase } from './support/seed';

const root = process.cwd();
const password = 'e2e-test-password-123';
const PANEL_SIZE_KEY = 'tacet_notes_panel_size';
const testMongoUriEnv = 'E2E_TEST_MONGODB_URI';
const profileIds = {
  student: 'tacet@E2E101',
  hiring_manager: 'tacet@E2E201',
  mentor: 'tacet@E2E301',
  studentB: 'tacet@E2E102',
} as const;

type SeededUser = {
  userId: string;
  role: 'student' | 'hiring_manager' | 'mentor';
  username: string;
  profileId: string;
};

const seededUsers = {} as Record<SeededUser['role'], SeededUser> & { studentB: SeededUser };
let seedConnection: Connection | undefined;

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

  for (const role of ['student', 'hiring_manager', 'mentor'] as const) {
    const user = await seedConnection.collection('users').findOne({ profileId: profileIds[role] });
    if (!user) throw new Error(`Global setup did not seed the ${role} test user.`);
    seededUsers[role] = {
      userId: user._id.toString(),
      username: user.username,
      profileId: user.profileId,
      role,
    };
  }
  const secondStudent = await seedConnection.collection('users').findOne({ profileId: profileIds.studentB });
  if (!secondStudent) throw new Error('Global setup did not seed the second student test user.');
  seededUsers.studentB = {
    userId: secondStudent._id.toString(),
    username: secondStudent.username,
    profileId: secondStudent.profileId,
    role: 'student',
  };
});

test.afterAll(async () => { await seedConnection?.close(); });

async function loginAs(page: Page, userOrRole: SeededUser | SeededUser['role']) {
  const user = typeof userOrRole === 'string' ? seededUsers[userOrRole] : userOrRole;
  const loginResponse = await page.context().request.post(`${appOrigin}/api/user/login`, {
    data: { profileId: user.profileId, password },
    timeout: 10_000,
  });
  expect(loginResponse.status()).toBe(200);
  const profileResponse = await page.context().request.get(`${appOrigin}/api/user/me`, { timeout: 10_000 });
  expect(profileResponse.status()).toBe(200);
  expect((await profileResponse.json()).user.role).toBe(user.role);
  await page.goto('/notes');
  if (user.role === 'student') {
    await expect(page.getByRole('button', { name: 'New note', exact: true })).toBeVisible();
  } else {
    await expect(page).toHaveURL(new URL('/', appOrigin).toString());
  }
}

async function createNote(page: Page, title: string, content = '') {
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  const titleInput = page.getByRole('textbox', { name: 'Note title' });
  const editor = page.getByRole('textbox', { name: 'Note content' });
  await expect(titleInput).toBeVisible();
  await titleInput.fill(title);
  if (content) await editor.fill(content);
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });
  return editor;
}

function noteRow(page: Page, title: string) {
  return page.getByRole('listitem').filter({ hasText: title });
}

test('signup UI: student sees the account-created ID and continues with a session', async ({ page }) => {
  const body = await submitSignup(page, 'student');
  const profileId = body.user.profileId as string;
  expect(profileId).toMatch(/^tacet@[A-Z]{3}\d{3}$/);
  await expect(page.getByRole('heading', { name: 'Account created', exact: true })).toBeVisible();
  await expect(page.getByText(profileId, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  await expect(page.getByText('You’ll need this Profile ID to log in.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/signup$/);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(new URL('/', appOrigin).toString());
});

test('signup UI: hiring manager role reports its registration API status', async ({ page }) => {
  await submitSignup(page, 'hiring_manager');
  await expect(page.getByRole('heading', { name: 'Account created', exact: true })).toBeVisible();
  await expect(page.getByText('Email verification is required before you can post.', { exact: true })).toBeVisible();
});

test('signup UI: mentor registration establishes a pending session that survives reload', async ({ page }) => {
  await submitSignup(page, 'mentor');
  await expect(page.getByRole('heading', { name: 'Account created', exact: true })).toBeVisible();
  await expect(page.getByText('Your mentor account is awaiting approval.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(new URL('/', appOrigin).toString());
  await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Awaiting approval', exact: true })).toBeVisible();
});

async function submitSignup(page: Page, role: SeededUser['role']) {
  await page.goto('/signup');
  const roleButton = role === 'student'
    ? /^Student\b/
    : role === 'hiring_manager'
      ? /^Hiring Team\b/
      : /^Mentor\b/;
  await page.getByRole('button', { name: roleButton }).click();

  const suffix = randomUUID().slice(0, 8);
  await page.locator('#fullName').fill(`E2E Signup ${role} ${suffix}`);
  await page.locator('#email').fill(role === 'student'
    ? `signup-${suffix}@university.edu`
    : `signup-${role}-${suffix}@example.test`);
  await page.locator('#phone').fill(`+1555${Date.now()}${Math.floor(Math.random() * 1000)}`);
  await page.locator('#password').fill(password);
  await page.locator('#confirmPassword').fill(password);

  if (role === 'hiring_manager') {
    await page.locator('#companyName').fill(`E2E Company ${suffix}`);
  } else {
    await page.locator('#collegeName').fill('E2E University');
    await page.locator('#collegeId').fill('E2E_TEST_COLLEGE');
  }

  const registrationResponse = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/register') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Create Account', exact: true }).click();
  const response = await registrationResponse;
  const status = response.status();
  console.info(`[signup] ${role}: POST /api/user/register -> HTTP ${status}`);
  test.info().annotations.push({ type: 'signup-api-status', description: `${role}: HTTP ${status}` });
  if (status < 200 || status >= 300) {
    const responseBody = await response.text();
    console.error(`[signup] ${role} registration response body: ${responseBody}`);
    await test.info().attach(`signup-${role}-registration-error.txt`, {
      body: Buffer.from(responseBody),
      contentType: response.headers()['content-type'] ?? 'text/plain',
    });
  }
  expect(status, `${role} signup API status was HTTP ${status}`).toBe(200);
  const body = await response.json();
  if (role === 'mentor') expect(body.user.mentorApprovalStatus).toBe('pending');

  const meResponse = await page.context().request.get(`${appOrigin}/api/user/me`, { timeout: 10_000 });
  if (meResponse.status() !== 200) {
    const responseBody = await meResponse.text();
    console.error(`[signup] ${role} GET /api/user/me -> HTTP ${meResponse.status()}: ${responseBody}`);
    await test.info().attach(`signup-${role}-session-error.txt`, {
      body: Buffer.from(responseBody),
      contentType: meResponse.headers()['content-type'] ?? 'text/plain',
    });
  }
  expect(meResponse.status()).toBe(200);
  const me = (await meResponse.json()).user;
  expect(me.role).toBe(role);
  if (role === 'mentor') expect(me.mentorApprovalStatus).toBe('pending');
  return body;
}

test('@smoke login UI accepts the seeded student credentials', async ({ page }) => {
  const student = seededUsers.student;
  await page.goto('/login');
  await page.locator('#profileId').fill(student.profileId);
  await page.locator('#password').fill(password);
  const responsePromise = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/login') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  expect((await responsePromise).status()).toBe(200);
  const me = await page.context().request.get(`${appOrigin}/api/user/me`, { timeout: 10_000 });
  expect(me.status()).toBe(200);
  expect((await me.json()).user.role).toBe('student');
});

// Notes link removed from navbar in commit 5a725d0 "docs: prepare security guidance for pilot"
// Notes feature is parked for pilot; re-enable when Notes returns
test.skip('navbar: only a logged-in student sees Notes; logged-out /notes redirects to login', async ({ browser, page }) => {
  for (const role of ['student', 'hiring_manager', 'mentor'] as const) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
    const rolePage = await context.newPage();
    await loginAs(rolePage, role);
    const notesLink = rolePage.getByRole('link', { name: 'Notes', exact: true });
    if (role === 'student') await expect(notesLink).toBeVisible();
    else await expect(notesLink).toHaveCount(0);
    await context.close();
  }

  await page.goto('/notes');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
});

test('student creates, types, reloads, renames, and confirms deletion of a note', async ({ page }) => {
  await loginAs(page, 'student');
  const title = `CRUD note ${randomUUID().slice(0, 8)}`;
  const text = 'This note survives a reload.';
  const editor = await createNote(page, title, text);
  await expect(editor).toHaveText(text);

  await page.reload();
  const row = noteRow(page, title);
  await expect(row).toBeVisible();
  await row.getByRole('button').first().click();
  await expect(page.getByRole('textbox', { name: 'Note content' })).toHaveText(text);

  page.once('dialog', async (dialog) => {
    expect(dialog.type()).toBe('prompt');
    await dialog.accept(`${title} renamed`);
  });
  await row.getByRole('button', { name: 'Rename', exact: true }).click();
  const renamedRow = noteRow(page, `${title} renamed`);
  await expect(renamedRow).toBeVisible();

  page.once('dialog', async (dialog) => {
    expect(dialog.type()).toBe('confirm');
    await dialog.accept();
  });
  await renamedRow.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(renamedRow).toHaveCount(0);
});

test('HTML clipboard paste keeps safe formatting in editable notes', async ({ page }) => {
  await loginAs(page, 'student');
  const title = `Clipboard note ${randomUUID().slice(0, 8)}`;
  const editor = await createNote(page, title);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const noteBeforePaste = await seedConnection!.collection('notes').findOne({
    userId: seededUsers.student.userId,
    title,
  });
  assert.ok(noteBeforePaste, 'The note should be created before clipboard content is pasted.');

  const clipboardHtml = '<p>Keep <strong>plain text</strong> &amp; punctuation.</p>';
  const clipboardText = 'Keep plain text & punctuation.';
  await page.evaluate(async ({ html, plain }) => {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([plain], { type: 'text/plain' }),
    })]);
  }, { html: clipboardHtml, plain: clipboardText });
  const saveResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith(`/api/notes/${noteBeforePaste._id}`) && response.request().method() === 'PATCH',
  );
  await editor.focus();
  await page.keyboard.press('Control+V');
  await expect(editor).toHaveText(clipboardText);
  const saveResponse = await saveResponsePromise;
  expect(saveResponse.status()).toBe(200);
  expect((await saveResponse.json()).note.content).toContain('<strong>plain text</strong>');
  expect((await saveResponse.json()).note.contentFormat).toBe('html');
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });

  await expect.poll(async () => {
    const saved = await seedConnection!.collection('notes').findOne({
      _id: noteBeforePaste._id,
      userId: seededUsers.student.userId,
      title,
    });
    return saved?.content;
  }).toContain('<strong>plain text</strong>');
  const stored = await seedConnection!.collection('notes').findOne({
    _id: noteBeforePaste._id,
    userId: seededUsers.student.userId,
    title,
  });
  assert.ok(stored, 'The pasted note should still exist in the seeded test database.');
  assert.match(String(stored?.content), /<strong>plain text<\/strong>/);
  assert.equal(stored?.contentFormat, 'html');
});

test('student can highlight text and the formatting survives reopening the note', async ({ page }) => {
  await loginAs(page, 'student');
  const title = `Highlight note ${randomUUID().slice(0, 8)}`;
  const editor = await createNote(page, title, 'Remember this important phrase.');
  await editor.focus();
  await page.keyboard.press('Control+A');
  await page.getByRole('button', { name: 'Highlight selected text' }).click();
  await expect(editor.locator('mark')).toHaveText('Remember this important phrase.');
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });
  await page.reload();
  await noteRow(page, title).getByRole('button').first().click();
  await expect(page.getByRole('textbox', { name: 'Note content' }).locator('mark'))
    .toHaveText('Remember this important phrase.');
});

test('student can dictate into a note through the Gnani transcription route', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
    } });
    class FakeRecorder {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {}
      start() {
        this.state = 'recording';
        setTimeout(() => this.ondataavailable?.({ data: new Blob(['test-audio'], { type: this.mimeType }) }), 0);
      }
      stop() { this.state = 'inactive'; setTimeout(() => this.onstop?.(), 0); }
    }
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: FakeRecorder });
    class FakeAudioContext {
      async decodeAudioData() {
        return { numberOfChannels: 1, sampleRate: 16_000, getChannelData: () => new Float32Array([0, 0, 0, 0]) };
      }
      async close() {}
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: FakeAudioContext });
  });
  await page.route('**/api/notes/transcribe', async (route) => {
    const contentType = await route.request().headerValue('content-type');
    const payload = route.request().postDataBuffer()?.toString('binary') ?? '';
    expect(contentType).toContain('multipart/form-data');
    expect(payload).toContain('audio/wav');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ transcript: 'Spoken class notes.' }) });
  });
  await loginAs(page, 'student');
  const editor = await createNote(page, `Dictation note ${randomUUID().slice(0, 8)}`, '');
  await page.getByRole('button', { name: 'Start dictation' }).click();
  await expect(page.getByRole('button', { name: 'Stop dictation' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await expect(editor).toHaveText('Spoken class notes.');
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });
});

test('resizing by drag persists after reload and captures three panel sizes', async ({ page }) => {
  await loginAs(page, 'student');
  const title = `Resize note ${randomUUID().slice(0, 8)}`;
  await createNote(page, title, 'Panel sizing fixture.');
  const panel = page.locator('section[style*="resize: both"]');
  await expect(panel).toBeVisible();
  const initial = await panel.boundingBox();
  expect(initial).not.toBeNull();

  const box = initial!;
  await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 110, box.y + box.height + 70, { steps: 10 });
  await page.mouse.up();

  const storedSize = await page.evaluate(() => JSON.parse(localStorage.getItem('tacet_notes_panel_size') || 'null')) as { width: number; height: number } | null;
  expect(storedSize).not.toBeNull();
  expect(storedSize!.width).toBeGreaterThan(box.width + 40);
  expect(storedSize!.height).toBeGreaterThan(box.height + 25);
  await page.reload();
  const restoredPanel = page.locator('section[style*="resize: both"]');
  await expect(restoredPanel).toHaveCSS('width', `${storedSize!.width}px`);
  await expect(restoredPanel).toHaveCSS('height', `${storedSize!.height}px`);

  await mkdir(path.join(root, 'e2e-artifacts'), { recursive: true });
  for (const size of [
    { width: 620, height: 500 },
    { width: 820, height: 650 },
    { width: 1_000, height: 780 },
  ]) {
    await page.evaluate(({ width, height, key }) => {
      localStorage.setItem(key, JSON.stringify({ width, height }));
    }, { ...size, key: PANEL_SIZE_KEY });
    await page.reload();
    const resizedPanel = page.locator('section[style*="resize: both"]');
    await expect(resizedPanel).toHaveCSS('width', `${size.width}px`);
    await expect(resizedPanel).toHaveCSS('height', `${size.height}px`);
    const row = noteRow(page, title);
    await expect(row).toBeVisible();
    await row.getByRole('button').first().click();
    await expect(page.getByRole('textbox', { name: 'Note content' })).toBeVisible();
    const screenshotPath = path.join(root, 'e2e-artifacts', `notes-panel-${size.width}x${size.height}.png`);
    await page.screenshot({
      path: screenshotPath,
      fullPage: true,
    });
    console.info(`[e2e screenshot] ${screenshotPath}`);
  }
});

test('notes are isolated between two student sessions', async ({ browser }) => {
  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await loginAs(pageA, 'student');
  const title = `Private note ${randomUUID().slice(0, 8)}`;
  await createNote(pageA, title, 'Only student A should read this.');
  const ownerNote = await seedConnection!.collection('notes').findOne({
    userId: seededUsers.student.userId,
    title,
  });
  assert.ok(ownerNote, 'owner note should be present in the isolated test DB');

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await loginAs(pageB, seededUsers.studentB);
  await expect(noteRow(pageB, title)).toHaveCount(0);
  const status = await pageB.evaluate(async (noteId) => {
    const response = await fetch(`/api/notes/${noteId}`);
    return response.status;
  }, ownerNote._id.toString());
  expect(status).toBe(404);
  await contextA.close();
  await contextB.close();
});

test('offline edits remain visible and autosave is expected to resume after reconnect', async ({ page, context }) => {
  await loginAs(page, 'student');
  const title = `Offline note ${randomUUID().slice(0, 8)}`;
  const editor = await createNote(page, title);

  await editor.fill('Before going offline.');
  await context.setOffline(true);
  const offlineText = 'Before going offline. More text typed offline.';
  await editor.fill(offlineText);
  await expect(editor).toHaveText(offlineText);
  await expect(page.getByRole('status')).toHaveText('Save failed', { timeout: 10_000 });

  await context.setOffline(false);
  const reconnectSucceeded = await expect(page.getByRole('status'))
    .toHaveText('Saved', { timeout: 3_000 })
    .then(() => true, () => false);
  await page.reload();
  const row = noteRow(page, title);
  await expect(row).toBeVisible();
  await row.getByRole('button').first().click();
  const persistedText = await page.getByRole('textbox', { name: 'Note content' }).innerText();
  expect.soft(reconnectSucceeded, 'autosave resumes after the connection returns').toBe(true);
  expect.soft(persistedText, 'offline text persists after reload').toBe(offlineText);
});

test('grid fade never masks the note editor or any of its ancestors', async ({ page }) => {
  await loginAs(page, 'student');
  await createNote(page, `Grid note ${randomUUID().slice(0, 8)}`);
  const editor = page.getByRole('textbox', { name: 'Note content' });
  const ancestorMasks = await editor.evaluate((element) => {
    const masks: Array<{ tag: string; maskImage: string }> = [];
    let current: Element | null = element;
    while (current) {
      masks.push({ tag: current.tagName.toLowerCase(), maskImage: getComputedStyle(current).maskImage });
      current = current.parentElement;
    }
    return masks;
  });
  for (const ancestor of ancestorMasks) {
    expect(ancestor.maskImage, `${ancestor.tag} should not apply a mask to note text`).toBe('none');
  }
});
