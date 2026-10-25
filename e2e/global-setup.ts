import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { appOrigin, e2eHost, e2ePort } from './env';

const password = 'e2e-test-password-123';
const setupMongoUriEnv = 'E2E_TEST_MONGODB_URI';
const buildTimeoutMs = 15 * 60_000;
const nextCliPath = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');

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

function testEnvironment(testMongoUri: string, sandboxMongoUri: string, nodeEnv = 'production'): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  for (const key of [
    'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH', 'PROCESSOR_ARCHITECTURE',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }

  Object.assign(env, {
    NODE_ENV: nodeEnv,
    NEXT_TELEMETRY_DISABLED: '1',
    MONGODB_URI: testMongoUri,
    SANDBOX_MONGODB_URI: sandboxMongoUri,
    JWT_SECRET: 'e2e-only-jwt-secret',
    NEO4J_URI: `bolt://${e2eHost}:1`,
    NEO4J_USER: 'e2e-only',
    NEO4J_PASSWORD: 'e2e-only',
    NVIDIA_API_KEY: 'e2e-only-dummy-key',
    RANKING_SERVICE_SECRET: 'e2e-only-ranking-secret',
    RANKING_SERVICE_URL: `http://${e2eHost}:1`,
    APP_BASE_URL: appOrigin,
  });
  return env;
}

async function seedVerifiedUsers(connection: Connection) {
  const collection = connection.collection('users');
  const passwordHash = await bcrypt.hash(password, 8);
  const now = new Date();

  const users = [
    ...(['student', 'hiring_manager', 'mentor'] as const).map((role, index) => ({
      role,
      profileId: profileIds[role],
      username: `E2E ${role}`,
      email: `e2e-${role}@example.test`,
      phone: `+1555000000${index + 1}`,
    })),
    {
      role: 'student' as const,
      profileId: 'tacet@E2E102',
      username: 'E2E student B',
      email: 'e2e-student-b@example.test',
      phone: '+15550000004',
    },
  ];

  for (const user of users) {
    const _id = new mongoose.Types.ObjectId();
    await collection.insertOne({
      _id,
      username: user.username,
      profileId: user.profileId,
      collegeId: user.role === 'hiring_manager' ? 'CAMPUS_DEFAULT' : 'E2E_TEST_COLLEGE',
      collegeName: user.role === 'hiring_manager' ? 'E2E Test Company' : 'E2E Test College',
      ...(user.role === 'hiring_manager' ? { companyId: 'COMP_E2E_TEST' } : {}),
      email: user.email,
      phone: user.phone,
      skills: [],
      branch: '',
      year: '',
      role: user.role,
      joinedAt: now,
      passwordHash,
      emailVerified: true,
      emailVerificationTokenIssuedAt: null,
      loggedOutAt: null,
    });
  }
}

function portOwner(port: number): string {
  try {
    if (process.platform === 'win32') {
      const command = `$listener = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($listener) { $owner = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue; if ($owner) { \"$($owner.ProcessName) (PID $($owner.Id))\" } else { \"PID $($listener.OwningProcess)\" } }`;
      return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' }).trim() || 'process name unavailable';
    }
    const pid = execFileSync('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split(/\s+/)[0];
    return pid ? `${execFileSync('ps', ['-p', pid, '-o', 'comm='], { encoding: 'utf8' }).trim()} (PID ${pid})` : 'process name unavailable';
  } catch {
    return 'process name unavailable';
  }
}

async function assertPortFree(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`E2E port ${port} is already in use by ${portOwner(port)}. Stop that process before running the E2E suite.`));
      } else {
        reject(error);
      }
    });
    probe.listen(port, e2eHost, () => probe.close((error) => error ? reject(error) : resolve()));
  });
}

function safeBuildOutput(output: string): string {
  return output
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[redacted connection string]')
    .replaceAll('e2e-only-jwt-secret', '[redacted test secret]')
    .replaceAll('e2e-only-dummy-key', '[redacted test key]')
    .replaceAll('e2e-only-ranking-secret', '[redacted test secret]');
}

async function killProcessTree(child: ChildProcess | undefined): Promise<void> {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  }
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, 5_000);
    child.once('exit', () => { clearTimeout(timeout); resolve(); });
  });
}

function runProductionBuild(env: NodeJS.ProcessEnv, onChild: (child: ChildProcess | undefined) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [nextCliPath, 'build'], {
      cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true,
    });
    onChild(child);
    let output = '';
    const collect = (chunk: Buffer) => { output = `${output}${chunk.toString()}`.slice(-20_000); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    const timeout = setTimeout(() => {
      void killProcessTree(child);
      reject(new Error(`Next production build exceeded ${Math.round(buildTimeoutMs / 60_000)} minutes.\n${safeBuildOutput(output)}`));
    }, buildTimeoutMs);
    child.once('error', (error) => {
      clearTimeout(timeout);
      onChild(undefined);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      onChild(undefined);
      if (code === 0) resolve();
      else reject(new Error(`Next production build exited with code ${code}.\n${safeBuildOutput(output)}`));
    });
  });
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  let mongo: MongoMemoryServer | undefined;
  let seedConnection: Connection | undefined;
  let buildProcess: ChildProcess | undefined;
  let appProcess: ChildProcess | undefined;
  let startupOutput = '';
  let ownsTestUri = false;
  let cleanupPromise: Promise<void> | undefined;

  const cleanup = () => cleanupPromise ??= (async () => {
    await killProcessTree(buildProcess);
    await killProcessTree(appProcess);

    if (process.platform === 'win32') {
      const instance = mongo?.instanceInfo?.instance;
      for (const child of [instance?.mongodProcess, instance?.killerProcess]) {
        if (child?.pid) {
          try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
        }
      }
    }

    await seedConnection?.close().catch(() => {});
    await mongo?.stop().catch(() => {});
    if (ownsTestUri) delete process.env[setupMongoUriEnv];
  })();

  const removeInterruptHandlers = () => {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
  };
  const interrupt = (exitCode: number) => {
    void cleanup().finally(() => process.exit(exitCode));
  };
  const onSigint = () => interrupt(130);
  const onSigterm = () => interrupt(143);
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

  try {
    await assertPortFree(e2ePort);
    mongo = new MongoMemoryServer({
      binary: { version: '7.0.14' },
      instance: { dbName: 'tacet_test_e2e_app' },
    });
    await mongo.start();
    const TEST_MONGODB_URI = databaseUri(mongo.getUri(), 'tacet_test_e2e_app');
    const SANDBOX_MONGODB_URI = databaseUri(TEST_MONGODB_URI, 'tacet_test_e2e_sandbox');
    assertTestDatabase(TEST_MONGODB_URI);
    assertTestDatabase(SANDBOX_MONGODB_URI);

    process.env[setupMongoUriEnv] = TEST_MONGODB_URI;
    ownsTestUri = true;
    seedConnection = await mongoose.createConnection(TEST_MONGODB_URI).asPromise();
    await seedVerifiedUsers(seedConnection);

    const appEnv = testEnvironment(TEST_MONGODB_URI, SANDBOX_MONGODB_URI);
    appEnv.NEXT_DIST_DIR = '.next-e2e';
    await runProductionBuild(appEnv, (child) => { buildProcess = child; });

    const startedAppProcess = spawn(process.execPath, [nextCliPath, 'start', '--hostname', e2eHost, '--port', String(e2ePort)], {
      cwd: process.cwd(),
      env: appEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    appProcess = startedAppProcess;
    for (const stream of [startedAppProcess.stdout, startedAppProcess.stderr]) {
      stream?.on('data', (chunk: Buffer) => { startupOutput = `${startupOutput}${chunk.toString()}`.slice(-6000); });
    }

    const readyDeadline = Date.now() + 90_000;
    while (Date.now() < readyDeadline) {
      if (startedAppProcess.exitCode !== null) {
        const safeOutput = safeBuildOutput(startupOutput);
        throw new Error(`Next production server exited with code ${startedAppProcess.exitCode}. ${safeOutput.slice(-2500)}`);
      }
      try {
        const response = await fetch(`${appOrigin}/api/healthcheck`, { signal: AbortSignal.timeout(2_000) });
        if (response.ok) break;
      } catch { /* Wait for Next to finish starting. */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (Date.now() >= readyDeadline) throw new Error(`Next production server did not become ready. ${safeBuildOutput(startupOutput).slice(-2500)}`);

    for (const route of ['/login', '/signup', '/notes', '/api/user/me']) {
      const response = await fetch(`${appOrigin}${route}`, { signal: AbortSignal.timeout(15_000) });
      if (route === '/api/user/me') assert.equal(response.status, 401, 'warmup profile request should be unauthenticated');
      else assert.ok(response.ok, `warmup ${route} returned HTTP ${response.status}`);
      await response.arrayBuffer();
    }

    return async () => {
      removeInterruptHandlers();
      await cleanup();
    };
  } catch (error) {
    removeInterruptHandlers();
    await cleanup();
    throw error;
  }
}
