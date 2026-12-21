import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { appOrigin, e2eHost, e2ePort } from './env';
import { startFakeCodeRunner, startFakeElevenLabs, startFakeGnani, startFakeNim, startFakeRankingService, type LocalService } from './support/fakes';
import { resetAndSeedE2eDatabase } from './support/seed';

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

function testEnvironment(testMongoUri: string, sandboxMongoUri: string, rankingUrl: string, runnerUrl: string, nimUrl: string, ttsUrl: string, sttUrl: string, nodeEnv = 'test'): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  for (const key of [
    'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH', 'PROCESSOR_ARCHITECTURE',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }

  Object.assign(env, {
    NODE_ENV: nodeEnv,
    TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge',
    CHALLENGE_RATE_LIMIT_WINDOW_MS: '900000',
    CHALLENGE_RATE_LIMIT_USER_MAX: '5',
    CHALLENGE_RATE_LIMIT_IP_MAX: '1000',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_FONT_GOOGLE_MOCKED_RESPONSES: path.join(process.cwd(), 'e2e', 'support', 'font-responses.cjs'),
    MONGODB_URI: testMongoUri,
    SANDBOX_MONGODB_URI: sandboxMongoUri,
    JWT_SECRET: 'e2e-only-test-secret-that-is-at-least-32-characters',
    NEO4J_URI: `bolt://${e2eHost}:1`,
    NEO4J_USER: 'e2e-only',
    NEO4J_PASSWORD: 'e2e-only',
    NVIDIA_API_KEY: 'e2e-only-dummy-key',
    RANKING_SERVICE_SECRET: 'e2e-only-ranking-secret',
    RANKING_SERVICE_URL: rankingUrl,
    TACET_TEST_RUNNER_URL: runnerUrl,
    // Required at startup; the test seam above means it is never sent anywhere.
    E2B_API_KEY: 'e2e-only-e2b-key',
    APP_BASE_URL: appOrigin,
    // The debate round is off by default, so the suite that exercises it has to
    // turn it on. Its model calls go to a local stand-in, never to NVIDIA.
    PACMAN_ENABLED: 'true',
    NVIDIA_NIM_URL: `${nimUrl}/v1/chat/completions`,
    // Voice on, pointed at local fakes. Without these the call panel never
    // mounts, and a test that means to exercise it silently tests the text
    // page instead - which is exactly what happened before these were added.
    // The values are placeholders; nothing outside this machine is reachable.
    ELEVENLABS_API_KEY_1: 'e2e-only-tts-key',
    ELEVENLABS_API_KEY_2: 'e2e-only-tts-key-2',
    ELEVENLABS_URL: ttsUrl,
    GNANI_API_KEY: 'e2e-only-stt-key',
    GNANI_STT_URL: `${sttUrl}/stt/v3/transcribe`,
  });
  return env;
}


function portOwner(port: number): string {
  try {
    if (process.platform === 'win32') {
      const command = `$listener = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($listener) { $owner = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue; if ($owner) { "$($owner.ProcessName) (PID $($owner.Id))" } else { "PID $($listener.OwningProcess)" } }`;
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
    try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* the process may already be gone */ }
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* the process may already be gone */ }
  }
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, 5_000);
    child.once('exit', () => { clearTimeout(timeout); resolve(); });
  });
}

function runProductionBuild(env: NodeJS.ProcessEnv, onChild: (child: ChildProcess | undefined) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    // Webpack supports worktrees whose dependencies are directory junctions.
    const child = spawn(process.execPath, [nextCliPath, 'build', '--webpack'], {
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
  let fakeNim: LocalService | undefined;
  let fakeElevenLabs: LocalService | undefined;
  let fakeGnani: LocalService | undefined;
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
          try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* the process may already be gone */ }
        }
      }
    }

    await seedConnection?.close().catch(() => {});
    const dbPath = mongo?.instanceInfo?.dbPath;
    await mongo?.stop().catch(() => {});
    if (dbPath) {
      const fs = await import('node:fs/promises');
      await fs.rm(dbPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
    await fakeCodeRunner?.close().catch(() => {});
    await fakeRankingService?.close().catch(() => {});
    await fakeNim?.close().catch(() => {});
    await fakeElevenLabs?.close().catch(() => {});
    await fakeGnani?.close().catch(() => {});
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
    fakeNim = await startFakeNim();
    fakeCodeRunner = await startFakeCodeRunner();
    fakeElevenLabs = await startFakeElevenLabs();
    fakeGnani = await startFakeGnani();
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
    await resetAndSeedE2eDatabase(seedConnection);

    const appEnv = testEnvironment(TEST_MONGODB_URI, SANDBOX_MONGODB_URI, fakeRankingService.url, `${fakeCodeRunner.url}/runner`, fakeNim.url, fakeElevenLabs.url, fakeGnani.url);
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

    for (const route of ['/login', '/signup', '/api/user/me']) {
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
