/**
 * npm run demo:local - the whole app on this machine, to click through by hand.
 *
 * A production build of the app, the ranking service, a MongoDB whose data stays
 * under .tacet-demo/, real E2B and the real model (counted and capped), and an
 * email stand-in that prints links instead of sending them. No real database is
 * reachable from it. See docs/LOCAL-DEMO.md.
 *
 *   npm run demo:local                  build, then run until Ctrl+C
 *   npm run demo:local -- --skip-build  run the last build again
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { RATE_LIMITER_NAMES } from '../../lib/rateLimitMode.ts';
import { assertDemoShell, DEMO_DATABASE, demoAppEnv, readKeys, spendCap } from './env.mjs';
import { DEMO_ACCOUNTS, seedDemo } from './seed.mjs';
import { startEmailStandIn, startMeter } from './services.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = path.join(root, '.tacet-demo');
const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');

const number = (name, fallback) => Number(process.env[name]) || fallback;
const PORTS = { app: number('DEMO_PORT', 3200), ranking: number('DEMO_RANKING_PORT', 8210), mongo: number('DEMO_MONGO_PORT', 27391) };
const LIMITS = {
  sandboxLimit: spendCap(process.env, 'DEMO_MAX_SANDBOXES', 200),
  modelLimit: spendCap(process.env, 'DEMO_MAX_MODEL_CALLS', 200),
};

const children = [];
const closers = [];
let stopping = false;

/** Stop only what this launcher started. */
async function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  for (const close of closers.reverse()) await close().catch(() => {});
  process.exit(code);
}

function assertPortFree(port, name) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(new Error(`Port ${port} (${name}) is in use. Is the demo already running? Set DEMO_PORT, DEMO_RANKING_PORT or DEMO_MONGO_PORT.`)));
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}

/** This checkout first, then the repository's other working copies. */
function checkouts() {
  try {
    const listed = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' })
      .split(/\r?\n/).filter((line) => line.startsWith('worktree ')).map((line) => path.resolve(line.slice('worktree '.length)));
    return [root, ...listed.filter((directory) => directory !== root)];
  } catch {
    return [root];
  }
}

function findKeys() {
  const files = process.env.DEMO_ENV_FILES
    ? process.env.DEMO_ENV_FILES.split(path.delimiter)
    : checkouts().flatMap((directory) => ['.env.local', '.env', path.join('ranking-service', '.env')].map((name) => path.join(directory, name)));
  const { values, sources } = readKeys(files, ['E2B_API_KEY', 'E2B_TEMPLATE', 'NVIDIA_API_KEY']);
  for (const name of ['E2B_API_KEY', 'NVIDIA_API_KEY']) {
    if (!values[name]) throw new Error(`${name} was not found. Put it in .env.local, or list env files in DEMO_ENV_FILES.`);
    console.log(`${name}: read from ${sources[name]}`);
  }
  return values;
}

function findPython() {
  const scripts = process.platform === 'win32' ? path.join('Scripts', 'python.exe') : path.join('bin', 'python');
  const candidates = [
    ...(process.env.DEMO_PYTHON ? [process.env.DEMO_PYTHON] : []),
    ...checkouts().flatMap((directory) => ['.venv', 'venv'].map((venv) => path.join(directory, 'ranking-service', venv, scripts))).filter(existsSync),
    'python',
  ];
  const needs = 'import fastapi, uvicorn, autogen, e2b, dotenv, httpx, fitz, multipart, openai';
  const python = candidates.find((candidate) => spawnSync(candidate, ['-c', needs], { stdio: 'ignore', timeout: 120_000 }).status === 0);
  if (!python) throw new Error('No Python has the ranking service requirements. Install ranking-service/requirements.txt into ranking-service/.venv, or set DEMO_PYTHON.');
  console.log(`Ranking service Python: ${python}`);
  return python;
}

function start(name, command, args, env) {
  const child = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => process.stdout.write(chunk.toString().replace(/^(?=.)/gm, `[${name}] `)));
  }
  child.on('exit', (code) => {
    if (stopping) return;
    console.error(`${name} stopped (exit code ${code}). Stopping the demo.`);
    void stop(1);
  });
  return child;
}

async function waitFor(name, url, ready) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !stopping) {
    try {
      if (ready(await fetch(url, { signal: AbortSignal.timeout(2_000) }))) return;
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${name} did not become ready.`);
}

async function main() {
  const startedAt = Date.now();
  assertDemoShell(process.env);
  await assertPortFree(PORTS.app, 'app');
  await assertPortFree(PORTS.ranking, 'ranking service');
  await assertPortFree(PORTS.mongo, 'database');
  const keys = findKeys();
  const python = findPython();

  mkdirSync(path.join(dataDir, 'mongo'), { recursive: true });
  const mongo = await MongoMemoryServer.create({
    binary: { version: '7.0.14' },
    instance: { dbPath: path.join(dataDir, 'mongo'), storageEngine: 'wiredTiger', port: PORTS.mongo, ip: '127.0.0.1' },
  });
  closers.push(() => mongo.stop({ doCleanup: false }));
  const database = (name) => `mongodb://127.0.0.1:${PORTS.mongo}/${name}`;

  const mailFile = path.join(dataDir, 'latest-emails.txt');
  const standIn = await startEmailStandIn({ env: process.env, file: mailFile });
  closers.push(standIn.close);
  const meter = await startMeter(LIMITS);
  closers.push(meter.close);

  const secret = () => randomBytes(48).toString('hex');
  const rankingSecret = secret();
  const baseUrl = `http://localhost:${PORTS.app}`;
  const shared = {
    // Not "production": that mode demands HTTPS, a real mail sender and Neo4j. The build is still the production one.
    NODE_ENV: 'test',
    E2B_API_KEY: keys.E2B_API_KEY,
    ...(keys.E2B_TEMPLATE ? { E2B_TEMPLATE: keys.E2B_TEMPLATE } : {}),
    E2B_API_URL: meter.e2bUrl,
    NVIDIA_API_KEY: keys.NVIDIA_API_KEY,
    RANKING_SERVICE_SECRET: rankingSecret,
  };
  const appEnv = demoAppEnv({
    root,
    shell: process.env,
    settings: {
      ...shared,
      NEXT_TELEMETRY_DISABLED: '1',
      MONGODB_URI: database(DEMO_DATABASE),
      SANDBOX_MONGODB_URI: database(`${DEMO_DATABASE}_sandbox`),
      JWT_SECRET: secret(),
      APP_BASE_URL: baseUrl,
      RESEND_API_KEY: 'local-demo-no-mail-is-sent',
      RESEND_BASE_URL: standIn.url,
      EMAIL_FROM: 'TACET local demo <demo@tacet.test>',
      // Neo4j is off: nothing listens here, and graph writes are best effort.
      NEO4J_URI: 'bolt://127.0.0.1:1',
      NEO4J_USER: 'off',
      NEO4J_PASSWORD: 'off',
      NEO4J_DATABASE: 'neo4j',
      NVIDIA_NIM_URL: meter.nimUrl,
      RANKING_SERVICE_URL: `http://127.0.0.1:${PORTS.ranking}`,
      RANK_SWEEP_SECRET: secret(),
      // Test mode switches limits off unless they are named. Keep them all on, as in production.
      TACET_TEST_ENFORCE_RATE_LIMITS: RATE_LIMITER_NAMES.join(','),
      // Every demo account signs up from this one address.
      REGISTER_RATE_LIMIT_IP_MAX: '1000',
    },
  });

  if (process.argv.includes('--skip-build') && existsSync(path.join(root, '.next', 'BUILD_ID'))) {
    console.log('Using the last build.');
  } else {
    console.log('Building the app (a few minutes)...');
    const { NODE_ENV: _runtimeMode, ...buildEnv } = appEnv;
    const build = spawn(process.execPath, [nextCli, 'build', '--webpack'], { cwd: root, env: buildEnv, stdio: 'inherit', windowsHide: true });
    children.push(build);
    const code = await new Promise((resolve) => build.once('exit', resolve));
    if (code !== 0) throw new Error(`The build failed (exit code ${code}).`);
  }

  const rankingEnv = demoAppEnv({
    root: dataDir,
    shell: process.env,
    settings: { ...shared, DEMO_METER_URL: meter.modelCallUrl, DEMO_RANKING_PORT: String(PORTS.ranking), PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' },
  });
  start('ranking', python, [path.join(root, 'scripts', 'demo', 'ranking.py')], rankingEnv);
  start('app', process.execPath, [nextCli, 'start', '--hostname', '127.0.0.1', '--port', String(PORTS.app)], appEnv);
  // Any answer at all means it is listening; without the shared secret it says 401.
  await waitFor('The ranking service', `http://127.0.0.1:${PORTS.ranking}/`, () => true);
  await waitFor('The app', `http://127.0.0.1:${PORTS.app}/api/healthcheck`, (response) => response.ok);

  const links = await seedDemo({ baseUrl: `http://127.0.0.1:${PORTS.app}`, mongoUri: database(DEMO_DATABASE), standIn, root });

  // For demo:smoke, and to find the links again.
  writeFileSync(path.join(dataDir, 'demo.json'), `${JSON.stringify({ baseUrl, links }, null, 2)}\n`);

  const used = meter.counts();
  console.log(`
TACET local demo is running: ${baseUrl}  (ready in ${Math.round((Date.now() - startedAt) / 1000)}s)

Log in at ${baseUrl}/login with a Profile ID and password:
${DEMO_ACCOUNTS.map((account) => `  ${account.label.padEnd(28)} ${account.profileId}  ${account.password}  (${account.email})`).join('\n')}

TACET's challenges (a student gets one by opening its link while logged in):
${links.map((link) => `  ${baseUrl}${link.url}  ${link.title}`).join('\n')}

Verification links are printed here and kept in ${mailFile}
Used so far: ${used.sandboxes}/${LIMITS.sandboxLimit} E2B sandboxes, ${used.modelCalls}/${LIMITS.modelLimit} model calls.
Neo4j is off. No email is sent. Press Ctrl+C to stop; the data is kept in ${path.join(dataDir, 'mongo')}
`);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => void stop(0));
main().catch((error) => {
  console.error(error.message);
  void stop(1);
});
