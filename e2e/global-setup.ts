import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { appOrigin, e2eHost, e2ePort } from './env';
import { e2eClass, e2eIds, e2ePassword, e2eProfiles } from './support/accounts';
import { startFakeCodeRunner, startFakeRankingService, type LocalService } from './support/fakes';

const setupMongoUriEnv = 'E2E_TEST_MONGODB_URI';
const buildTimeoutMs = 15 * 60_000;
const nextCliPath = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');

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

function testEnvironment(testMongoUri: string, sandboxMongoUri: string, rankingUrl: string, judge0Url: string, nodeEnv = 'production'): NodeJS.ProcessEnv {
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
    RANKING_SERVICE_URL: rankingUrl,
    JUDGE0_URL: judge0Url,
    APP_BASE_URL: appOrigin,
  });
  return env;
}

async function seedVerifiedUsers(connection: Connection) {
  const users = connection.collection('users');
  const companies = connection.collection('companies');
  const classes = connection.collection('classes');
  const memberships = connection.collection('classmemberships');
  const problems = connection.collection('problems');
  const submissions = connection.collection('submissions');
  const passwordHash = await bcrypt.hash(e2ePassword, 12);
  const classPasswordHash = await bcrypt.hash(e2eClass.password, 12);
  const now = new Date();
  const definitions = [
    { key: 'admin', role: 'admin', profileId: e2eProfiles.admin, username: 'E2E admin', email: 'e2e-admin@example.test', phone: '+15550000006', collegeId: '', collegeName: '' },
    { key: 'student', role: 'student', profileId: e2eProfiles.student, username: 'E2E student', email: 'e2e-student@example.test', phone: '+15550000001', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College' },
    { key: 'studentB', role: 'student', profileId: e2eProfiles.studentB, username: 'E2E student B', email: 'e2e-student-b@example.test', phone: '+15550000004', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College' },
    { key: 'hiringManager', role: 'hiring_manager', profileId: e2eProfiles.hiringManager, username: 'E2E hiring_manager', email: 'e2e-hiring_manager@example.test', phone: '+15550000002', collegeId: 'CAMPUS_DEFAULT', collegeName: 'E2E Test Company', companyId: 'COMP_E2E_TEST' },
    { key: 'mentor', role: 'mentor', profileId: e2eProfiles.mentor, username: 'E2E mentor', email: 'e2e-mentor@example.test', phone: '+15550000003', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College', mentorApprovalStatus: 'approved' },
    { key: 'pendingMentor', role: 'mentor', profileId: e2eProfiles.pendingMentor, username: 'E2E pending mentor', email: 'e2e-pending-mentor@example.test', phone: '+15550000005', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College', mentorApprovalStatus: 'pending' },
  ] as const;
  const userIds: Record<(typeof definitions)[number]['key'], mongoose.Types.ObjectId> = {} as any;

  for (const user of definitions) {
    const _id = new mongoose.Types.ObjectId();
    userIds[user.key] = _id;
    await users.insertOne({
      _id,
      username: user.username,
      profileId: user.profileId,
      collegeId: user.collegeId,
      collegeName: user.collegeName,
      ...('companyId' in user ? { companyId: user.companyId } : {}),
      email: user.email,
      phone: user.phone,
      skills: [],
      branch: '',
      year: '',
      avatarUrl: '',
      role: user.role,
      joinedAt: now,
      passwordHash,
      emailVerified: true,
      emailVerificationTokenIssuedAt: null,
      loggedOutAt: null,
      ...('mentorApprovalStatus' in user ? { mentorApprovalStatus: user.mentorApprovalStatus } : {}),
      ...(user.key === 'mentor' ? { approvedBy: userIds.admin, approvedAt: now } : {}),
    });
  }

  await companies.insertOne({ companyId: 'COMP_E2E_TEST', name: 'E2E Test Company', createdBy: userIds.hiringManager, createdAt: now });

  const classObjectId = new mongoose.Types.ObjectId(e2eIds.class);
  const mentorProblemId = new mongoose.Types.ObjectId(e2eIds.mentorProblem);
  const hiringManagerProblemId = new mongoose.Types.ObjectId(e2eIds.hiringManagerProblem);
  await classes.insertOne({
    _id: classObjectId,
    mentorId: userIds.mentor,
    collegeId: 'E2E_TEST_COLLEGE',
    name: 'E2E Algorithms',
    classId: e2eClass.classId,
    passwordHash: classPasswordHash,
    qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN8sAAAAASUVORK5CYII=',
    createdAt: now,
    updatedAt: now,
  });
  await memberships.insertOne({ classId: classObjectId, studentId: userIds.studentB, status: 'pending', requestedAt: now, createdAt: now, updatedAt: now });
  await problems.insertOne({
    _id: mentorProblemId,
    title: 'E2E Add Two Numbers',
    description: 'Read two integers and print their sum.',
    difficulty: 'Easy',
    status: 'open',
    collegeId: 'E2E_TEST_COLLEGE',
    classId: classObjectId,
    problemType: 'class_assignment',
    problemFormat: 'coding',
    gradingMode: 'stdin_stdout',
    language: 'python',
    testCases: [{ input: '1 2', expectedOutput: '3', hidden: false }],
    referenceSolution: 'Read two integers and print their sum.',
    postedBy: userIds.mentor,
    postedByRole: 'mentor',
    requiredSkills: [{ name: 'Problem solving', weight: 1 }],
    variants: [{ variantId: 'e2e-mentor-default', title: 'E2E Add Two Numbers', description: 'Add two integers.' }],
    createdAt: now,
  });
  await problems.insertOne({
    _id: hiringManagerProblemId,
    title: 'E2E Product Brief',
    description: 'Describe a practical solution to the product brief.',
    difficulty: 'Medium',
    status: 'open',
    companyId: 'COMP_E2E_TEST',
    problemType: 'company',
    problemFormat: 'open_ended',
    postedBy: userIds.hiringManager,
    postedByRole: 'hiring_manager',
    requiredSkills: [{ name: 'Communication', weight: 1 }],
    variants: [{ variantId: 'e2e-company-default', title: 'E2E Product Brief', description: 'Describe a practical solution.' }],
    createdAt: now,
  });
  await submissions.insertOne({
    _id: new mongoose.Types.ObjectId(e2eIds.submission),
    problemId: hiringManagerProblemId,
    studentId: userIds.studentB,
    content: 'I would validate the workflow, prioritize users, and measure the outcome.',
    code: null,
    language: null,
    testResults: [],
    correctnessScore: null,
    correctnessGatePassed: null,
    status: 'submitted',
    aiScore: null,
    aiRationale: null,
    submittedAt: now,
    createdAt: now,
    updatedAt: now,
  });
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
  let fakeRankingService: LocalService | undefined;
  let fakeCodeRunner: LocalService | undefined;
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
    await fakeCodeRunner?.close().catch(() => {});
    await fakeRankingService?.close().catch(() => {});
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
    const rankingSecret = 'e2e-only-ranking-secret';
    fakeRankingService = await startFakeRankingService(rankingSecret);
    fakeCodeRunner = await startFakeCodeRunner();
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

    const appEnv = testEnvironment(TEST_MONGODB_URI, SANDBOX_MONGODB_URI, fakeRankingService.url, `${fakeCodeRunner.url}/submissions?wait=true`);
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
