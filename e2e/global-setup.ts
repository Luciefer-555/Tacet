import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const appOrigin = 'http://127.0.0.1:3100';
const password = 'e2e-test-password-123';
const setupMongoUriEnv = 'E2E_TEST_MONGODB_URI';

type SeedRole = 'student' | 'hiring_manager' | 'mentor';

const profileIds: Record<SeedRole, string> = {
  student: 'tacet@E2E101',
  hiring_manager: 'tacet@E2E201',
  mentor: 'tacet@E2E301',
};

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

async function seedVerifiedUsers(connection: Connection) {
  const collection = connection.collection('users');
  const passwordHash = await bcrypt.hash(password, 8);
  const now = new Date();

  for (const [index, role] of (['student', 'hiring_manager', 'mentor'] as const).entries()) {
    const _id = new mongoose.Types.ObjectId();
    await collection.insertOne({
      _id,
      username: `E2E ${role}`,
      profileId: profileIds[role],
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

export default async function globalSetup(): Promise<() => Promise<void>> {
  let mongo: MongoMemoryServer | undefined;
  let seedConnection: Connection | undefined;
  let appProcess: ChildProcess | undefined;
  let startupOutput = '';
  let ownsTestUri = false;

  const cleanup = async () => {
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
    if (ownsTestUri) delete process.env[setupMongoUriEnv];
  };

  try {
    mongo = await MongoMemoryServer.create({
      binary: { version: '7.0.14' },
      instance: { dbName: 'tacet_test_e2e_app' },
    });
    const TEST_MONGODB_URI = databaseUri(mongo.getUri(), 'tacet_test_e2e_app');
    const SANDBOX_MONGODB_URI = databaseUri(TEST_MONGODB_URI, 'tacet_test_e2e_sandbox');
    assertTestDatabase(TEST_MONGODB_URI);
    assertTestDatabase(SANDBOX_MONGODB_URI);

    process.env[setupMongoUriEnv] = TEST_MONGODB_URI;
    ownsTestUri = true;
    seedConnection = await mongoose.createConnection(TEST_MONGODB_URI).asPromise();
    await seedVerifiedUsers(seedConnection);

    const startedAppProcess = spawn(
      process.execPath,
      [path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--hostname', '127.0.0.1', '--port', '3100'],
      {
        cwd: process.cwd(),
        env: testEnvironment(TEST_MONGODB_URI, SANDBOX_MONGODB_URI),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      }
    );
    appProcess = startedAppProcess;
    for (const stream of [startedAppProcess.stdout, startedAppProcess.stderr]) {
      stream?.on('data', (chunk: Buffer) => { startupOutput = `${startupOutput}${chunk.toString()}`.slice(-6000); });
    }

    const readyDeadline = Date.now() + 90_000;
    while (Date.now() < readyDeadline) {
      if (startedAppProcess.exitCode !== null) {
        const safeOutput = startupOutput
          .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[redacted connection string]')
          .replaceAll('e2e-only-jwt-secret', '[redacted test secret]')
          .replaceAll('e2e-only-dummy-key', '[redacted test key]')
          .replaceAll('e2e-only-ranking-secret', '[redacted test secret]');
        throw new Error(`Next dev server exited with code ${startedAppProcess.exitCode}. ${safeOutput.slice(-2500)}`);
      }
      try {
        const response = await fetch(`${appOrigin}/api/healthcheck`, { signal: AbortSignal.timeout(2_000) });
        if (response.ok) break;
      } catch { /* Wait for Next to finish starting. */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (Date.now() >= readyDeadline) throw new Error(`Next dev server did not become ready. ${startupOutput.slice(-2500)}`);

    for (const route of ['/login', '/signup', '/notes', '/api/user/me']) {
      const response = await fetch(`${appOrigin}${route}`, { signal: AbortSignal.timeout(15_000) });
      if (route === '/api/user/me') assert.equal(response.status, 401, 'warmup profile request should be unauthenticated');
      else assert.ok(response.ok, `warmup ${route} returned HTTP ${response.status}`);
      await response.arrayBuffer();
    }

    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
