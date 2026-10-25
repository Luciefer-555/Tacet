import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import bcrypt from 'bcryptjs';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { expect, test, type Page } from '@playwright/test';

const root = process.cwd();
const appOrigin = 'http://127.0.0.1:3100';
const password = 'e2e-test-password-123';
const PANEL_SIZE_KEY = 'tacet_notes_panel_size';
const mongoBinaryVersion = '7.0.14';

type SeededUser = {
  userId: string;
  role: 'student' | 'hiring_manager' | 'mentor';
  username: string;
  profileId: string;
};

const seededUsers: Record<SeededUser['role'], SeededUser> = {} as Record<SeededUser['role'], SeededUser>;
let mongo: MongoMemoryServer | undefined;
let seedConnection: Connection | undefined;
let appProcess: ChildProcess | undefined;
let startupOutput = '';

function databaseUri(baseUri: string, databaseName: string): string {
  const uri = new URL(baseUri);
  uri.pathname = `/${databaseName}`;
  uri.search = '';
  return uri.toString();
}

function assertTestDatabase(uri: string): string {
  const name = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''));
  if (!/test/i.test(name)) throw new Error(`Refusing non-test database name: ${name}`);
  return name;
}

function testEnvironment(testMongoUri: string, sandboxMongoUri: string): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  for (const key of [
    'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH', 'PROCESSOR_ARCHITECTURE',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }

  Object.assign(env, {
    NODE_ENV: 'development',
    NEXT_TELEMETRY_DISABLED: '1',
    MONGODB_URI: testMongoUri,
    SANDBOX_MONGODB_URI: sandboxMongoUri,
    JWT_SECRET: 'e2e-only-jwt-secret',
    NEO4J_URI: 'bolt://127.0.0.1:1',
    NEO4J_USER: 'e2e-only',
    NEO4J_PASSWORD: 'e2e-only',
    NVIDIA_API_KEY: 'e2e-only-dummy-key',
    RANKING_SERVICE_SECRET: 'e2e-only-ranking-secret',
    RANKING_SERVICE_URL: 'http://127.0.0.1:1',
    APP_BASE_URL: appOrigin,
  });
  return env;
}

async function seedUsers(connection: Connection) {
  const collection = connection.collection('users');
  const passwordHash = await bcrypt.hash(password, 8);
  const now = new Date();

  for (const [index, role] of (['student', 'hiring_manager', 'mentor'] as const).entries()) {
    const _id = new mongoose.Types.ObjectId();
    const user: SeededUser = {
      userId: _id.toString(),
      role,
      username: `E2E ${role}`,
      profileId: `tacet@E2E${index + 1}01`,
    };
    seededUsers[role] = user;
    await collection.insertOne({
      _id,
      username: user.username,
      profileId: user.profileId,
      collegeId: role === 'hiring_manager' ? 'CAMPUS_DEFAULT' : 'E2E_TEST_COLLEGE',
      collegeName: role === 'hiring_manager' ? 'E2E Test Company' : 'E2E Test College',
      ...(role === 'hiring_manager' ? { companyId: 'COMP_E2E_TEST' } : {}),
      email: `e2e-${role}@example.test`,
      phone: `+1555000000${index + 1}`,
      skills: [],
      branch: '',
      year: '',
      role,
      joinedAt: now,
      passwordHash,
      emailVerified: true,
      emailVerificationTokenIssuedAt: null,
      loggedOutAt: null,
    });
  }
}

async function waitForApp() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (appProcess?.exitCode !== null && appProcess?.exitCode !== undefined) {
      const safeOutput = startupOutput
        .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[mongodb-uri]')
        .replaceAll('e2e-only-jwt-secret', '[test-secret]')
        .replaceAll('e2e-only-dummy-key', '[test-key]')
        .replaceAll('e2e-only-ranking-secret', '[test-secret]');
      throw new Error(`Next dev server exited with code ${appProcess.exitCode}. ${safeOutput.slice(-2500)}`);
    }
    try {
      const response = await fetch(`${appOrigin}/api/healthcheck`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch { /* The server is still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Next dev server did not become ready within 90 seconds. ${startupOutput.slice(-2500)}`);
}

async function cleanup() {
  if (appProcess?.pid && appProcess.exitCode === null) {
    if (process.platform === 'win32') {
      try { execFileSync('taskkill.exe', ['/PID', String(appProcess.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    } else {
      try { process.kill(-appProcess.pid, 'SIGTERM'); } catch {}
    }
    await new Promise<void>((resolve) => {
      if (!appProcess || appProcess.exitCode !== null) return resolve();
      appProcess.once('exit', () => resolve());
      const timeout = setTimeout(resolve, 5_000);
      timeout.unref();
    });
  }
  await seedConnection?.close().catch(() => {});
  await mongo?.stop().catch(() => {});
  seedConnection = undefined;
  mongo = undefined;
  appProcess = undefined;
}

test.beforeAll(async () => {
  test.setTimeout(150_000);
  try {
    mongo = await MongoMemoryServer.create({
      binary: { version: mongoBinaryVersion },
      instance: { dbName: 'tacet_test_e2e_app' },
    });
    const TEST_MONGODB_URI = databaseUri(mongo.getUri(), 'tacet_test_e2e_app');
    const SANDBOX_MONGODB_URI = databaseUri(TEST_MONGODB_URI, 'tacet_test_e2e_sandbox');
    assertTestDatabase(TEST_MONGODB_URI);
    assertTestDatabase(SANDBOX_MONGODB_URI);

    seedConnection = await mongoose.createConnection(TEST_MONGODB_URI).asPromise();
    await seedUsers(seedConnection);

    appProcess = spawn(
      process.execPath,
      [path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--hostname', '127.0.0.1', '--port', '3100'],
      {
        cwd: root,
        env: testEnvironment(TEST_MONGODB_URI, SANDBOX_MONGODB_URI),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      }
    );
    for (const stream of [appProcess.stdout, appProcess.stderr]) {
      stream?.on('data', (chunk: Buffer) => { startupOutput = `${startupOutput}${chunk.toString()}`.slice(-6000); });
    }
    await waitForApp();
  } catch (error) {
    await cleanup();
    throw error;
  }
});

test.afterAll(async () => {
  test.setTimeout(15_000);
  await cleanup();
});

async function loginAs(page: Page, role: SeededUser['role']) {
  const user = seededUsers[role];
  await page.goto('/login');
  await page.getByLabel(/Profile ID/).fill(user.profileId);
  await page.getByLabel(/^Password/).fill(password);
  const loginResponse = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/login') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  expect((await loginResponse).status()).toBe(200);
  await page.goto('/notes');
  await expect(page.getByRole('button', { name: 'New note', exact: true })).toBeVisible();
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

test('signup UI: student role reports its registration API status', async ({ page }) => {
  await submitSignup(page, 'student');
});

test('signup UI: hiring manager role reports its registration API status', async ({ page }) => {
  await submitSignup(page, 'hiring_manager');
});

test('signup UI: mentor role reports its registration API status', async ({ page }) => {
  await submitSignup(page, 'mentor');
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
  await page.getByLabel(/Full Name/).fill(`E2E Signup ${role} ${suffix}`);
  await page.getByLabel(/Email address/).fill(role === 'student'
    ? `signup-${suffix}@university.edu`
    : `signup-${role}-${suffix}@example.test`);
  await page.getByLabel(/Phone number/).fill(`+1555${Date.now()}${Math.floor(Math.random() * 1000)}`);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByLabel(/Confirm Password/).fill(password);

  if (role === 'hiring_manager') {
    await page.getByLabel(/Company \/ Organization Name/).fill(`E2E Company ${suffix}`);
  } else {
    await page.getByLabel(/College \/ University/).fill('E2E University');
    await page.getByLabel(/College ID \/ Campus code/).fill('E2E_TEST_COLLEGE');
  }

  const registrationResponse = page.waitForResponse((response) =>
    response.url().endsWith('/api/user/register') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Create Account', exact: true }).click();
  const response = await registrationResponse;
  const status = response.status();
  console.info(`[signup] ${role}: POST /api/user/register -> HTTP ${status}`);
  test.info().annotations.push({ type: 'signup-api-status', description: `${role}: HTTP ${status}` });
  expect(status, `${role} signup API status was HTTP ${status}`).toBe(200);
}

test('navbar: only a logged-in student sees Notes; logged-out /notes remains visible but unauthorized', async ({ browser, page }) => {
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
  await expect(page.getByRole('link', { name: 'Notes', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Log In', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Apply', exact: true })).toBeVisible();
  await expect(page.getByText('Your private writing space')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Unauthorized');
});

test('student creates, types, reloads, renames, and confirms deletion of a note', async ({ page }) => {
  await loginAs(page, 'student');
  const title = `CRUD note ${randomUUID().slice(0, 8)}`;
  const text = 'This note survives a reload.';
  const editor = await createNote(page, title, text);
  await expect(editor).toHaveValue(text);

  await page.reload();
  const row = noteRow(page, title);
  await expect(row).toBeVisible();
  await row.getByRole('button').first().click();
  await expect(page.getByRole('textbox', { name: 'Note content' })).toHaveValue(text);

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

test('HTML clipboard paste is stored and shown as plain text', async ({ page }) => {
  await loginAs(page, 'student');
  const title = `Clipboard note ${randomUUID().slice(0, 8)}`;
  const editor = await createNote(page, title);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

  const clipboardHtml = '<p>Keep <strong>plain text</strong> &amp; punctuation.</p>';
  const clipboardText = 'Keep plain text & punctuation.';
  await page.evaluate(async ({ html, plain }) => {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([plain], { type: 'text/plain' }),
    })]);
  }, { html: clipboardHtml, plain: clipboardText });
  await editor.focus();
  await page.keyboard.press('Control+V');
  await expect(editor).toHaveValue(clipboardText);
  await expect(page.getByRole('status')).toHaveText('Saved', { timeout: 10_000 });

  const stored = await seedConnection!.collection('notes').findOne({
    userId: seededUsers.student.userId,
    title,
  });
  assert.equal(stored?.content, clipboardText);
  assert.doesNotMatch(String(stored?.content), /<\/?(?:p|strong|em)\b/i);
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
    await page.screenshot({
      path: path.join(root, 'e2e-artifacts', `notes-panel-${size.width}x${size.height}.png`),
      fullPage: true,
    });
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
  await loginAs(pageB, 'student');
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
  await expect(editor).toHaveValue(offlineText);
  await expect(page.getByRole('status')).toHaveText('Save failed', { timeout: 10_000 });

  await context.setOffline(false);
  const reconnectSucceeded = await expect(page.getByRole('status'))
    .toHaveText('Saved', { timeout: 3_000 })
    .then(() => true, () => false);
  await page.reload();
  const row = noteRow(page, title);
  await expect(row).toBeVisible();
  await row.getByRole('button').first().click();
  const persistedText = await page.getByRole('textbox', { name: 'Note content' }).inputValue();
  expect.soft(reconnectSucceeded, 'autosave resumes after the connection returns').toBe(true);
  expect.soft(persistedText, 'offline text persists after reload').toBe(offlineText);
});

test('grid fade never masks the textarea or any of its ancestors', async ({ page }) => {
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
