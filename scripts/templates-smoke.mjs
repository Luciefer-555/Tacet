/**
 * Real E2B through the app's own routes, for the multi-file templates, and the
 * two templates that use no sandbox. Opt-in: every sandbox is billed. It builds
 * and starts the app on a throwaway database on this machine (the local demo's
 * pieces), so no real database, mail sender or model is reachable.
 *
 *   node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/templates-smoke.mjs --allow --keys .env.local
 *
 *   --keys <file>   env file to read E2B_API_KEY and E2B_TEMPLATE from (nothing else is read)
 *   --skip-build    start the last production build again
 *   --max <n>       refuse to create more than n sandboxes (default 30)
 *   --serve         keep the app running afterwards, to look at it in a browser
 *   --only <a,b>    only these templates
 *   --publish-only  publish and check the student view, submit nothing to the sandbox
 *
 * For each template: the company's solution is run and the challenge published,
 * a correct submission passes, a wrong one fails, the starting code fails, and
 * with E2B unreachable a submission answers 503 and uses no attempt. It prints
 * statuses, scores, timings and the sandbox count only.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { buildCreateRequest, buildVerifyRequest, newDraft, solutionOf } from '../lib/postingForm.ts';
import { bundleFiles, WORKSPACE_LIMITS } from '../lib/workspace.ts';
import { runCreateAdmin } from './create-admin.mjs';
import { demoDrafts } from './demo/challenges.mjs';
import { assertDemoShell, DEMO_DATABASE, demoAppEnv, readKeys } from './demo/env.mjs';
import { DEMO_ACCOUNTS } from './demo/seed.mjs';
import { startEmailStandIn, startMeter } from './demo/services.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const PORT = 3300;
const MONGO_PORT = 27393;
const BASE = `http://127.0.0.1:${PORT}`;

const NODE_PROJECT = {
  ...newDraft(), kind: 'project_task', title: 'Project: a receipt in Node', description: 'Fix both files.', closesAt: '',
  language: 'javascript', referenceLanguage: 'javascript',
  files: [
    { path: 'pricing.js', content: 'exports.lineTotal = (price) => price;\n', solution: 'exports.lineTotal = (price, count) => price * count;\n' },
    { path: 'receipt.js', content: "const { lineTotal } = require('./pricing');\nexports.total = (lines) => lines.reduce((sum, [p, c]) => sum + lineTotal(p, c), 0);\n", solution: "const { lineTotal } = require('./pricing');\nexports.total = (lines) => lines.reduce((sum, [p, c]) => sum + lineTotal(p, c), 0);\n" },
  ],
  tests: [{ input: "const { total } = require('./receipt');\nconsole.log(total([[5, 2], [3, 1]]));\n", expectedOutput: '', hidden: true }],
};

/** A dataset just under the limit, to show a file that size reaches the sandbox. */
function largeDataset() {
  const header = 'value\n';
  const rows = Math.floor((WORKSPACE_LIMITS.bytes - header.length) / 2);
  return {
    ...newDraft(), kind: 'data_science', title: 'Data: a dataset at the size limit', description: 'Sum the column.', closesAt: '',
    language: 'python', referenceLanguage: 'python', dataFiles: [{ path: 'big.csv', content: header + '1\n'.repeat(rows) }],
    referenceSolution: 'import pandas as pd\nprint(int(pd.read_csv("big.csv").value.sum()))\n',
    tests: [{ input: '', expectedOutput: '', hidden: true }],
    rows,
  };
}

/** What a wrong submission looks like, per template. */
function wrongAnswer(key, draft) {
  if (key === 'devops') return bundleFiles([{ path: 'deploy.sh', content: '#!/usr/bin/env bash\necho web-2\necho web-3\n' }]);
  if (key === 'data_science') return 'print("south 36.00")\n';
  return bundleFiles(draft.files.map((file) => ({ path: file.path, content: file.path.startsWith('pricing') ? file.solution.replace('price * count', 'price + count') : file.solution })));
}

const startingCode = (draft) => (draft.kind === 'data_science' ? draft.starterCode : bundleFiles(draft.files.map(({ path: name, content }) => ({ path: name, content }))));

function flag(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function http(method, route, { body, cookie } = {}) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(6 * 60_000),
  });
  const text = await response.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text, cookie: response.headers.getSetCookie().map((entry) => entry.split(';')[0]).join('; ') };
}

async function main() {
  if (!process.argv.includes('--allow')) throw new Error('Pass --allow after approving real E2B sandbox use (it is billed).');
  assertDemoShell(process.env);
  const keyFile = flag('--keys');
  const { values } = readKeys(keyFile ? [keyFile] : [], ['E2B_API_KEY', 'E2B_TEMPLATE']);
  if (!values.E2B_API_KEY) throw new Error('E2B_API_KEY was not found. Pass --keys <env file>.');
  const cap = Number(flag('--max') ?? 30);
  const only = flag('--only')?.split(',');
  const wanted = (key) => !only || only.includes(key);
  const publishOnly = process.argv.includes('--publish-only');

  const closers = [];
  let app;
  let failures = 0;
  let billedSeconds = 0;
  try {
    const mongo = await MongoMemoryServer.create({ binary: { version: '7.0.14' }, instance: { port: MONGO_PORT, ip: '127.0.0.1' } });
    closers.push(() => mongo.stop());
    const mongoUri = `mongodb://127.0.0.1:${MONGO_PORT}/${DEMO_DATABASE}`;
    const standIn = await startEmailStandIn({ env: process.env, file: path.join(root, '.tacet-demo', 'smoke-emails.txt'), log: () => {} });
    closers.push(standIn.close);
    const meter = await startMeter({ sandboxLimit: cap, modelLimit: 0, log: () => {} });
    let meterOpen = true;
    closers.push(async () => { if (meterOpen) await meter.close(); });

    const secret = () => randomBytes(48).toString('hex');
    const env = demoAppEnv({
      root,
      shell: process.env,
      settings: {
        NODE_ENV: 'test',
        NEXT_TELEMETRY_DISABLED: '1',
        E2B_API_KEY: values.E2B_API_KEY,
        ...(values.E2B_TEMPLATE ? { E2B_TEMPLATE: values.E2B_TEMPLATE } : {}),
        E2B_API_URL: meter.e2bUrl,
        MONGODB_URI: mongoUri,
        SANDBOX_MONGODB_URI: `${mongoUri}_sandbox`,
        JWT_SECRET: secret(),
        APP_BASE_URL: `http://localhost:${PORT}`,
        RESEND_API_KEY: 'templates-smoke-no-mail-is-sent',
        RESEND_BASE_URL: standIn.url,
        EMAIL_FROM: 'TACET smoke <smoke@tacet.test>',
        NEO4J_URI: 'bolt://127.0.0.1:1',
        NEO4J_USER: 'off',
        NEO4J_PASSWORD: 'off',
        NEO4J_DATABASE: 'neo4j',
        RANKING_SERVICE_URL: 'http://127.0.0.1:1',
        RANKING_SERVICE_SECRET: secret(),
      },
    });
    if (!process.argv.includes('--skip-build')) {
      console.log('Building the app...');
      const { NODE_ENV: _mode, ...buildEnv } = env;
      const build = spawnSync(process.execPath, [nextCli, 'build', '--webpack'], { cwd: root, env: buildEnv, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
      if (build.status !== 0) throw new Error('The build failed.');
    }
    const logs = [];
    app = spawn(process.execPath, [nextCli, 'start', '--hostname', '127.0.0.1', '--port', String(PORT)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    for (const stream of [app.stdout, app.stderr]) stream.on('data', (chunk) => logs.push(chunk.toString()));
    for (let ready = false, tries = 0; !ready; tries += 1) {
      if (tries > 120) throw new Error('The app did not become ready.');
      ready = await fetch(`${BASE}/api/healthcheck`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 500));
    }

    await mongoose.connect(mongoUri);
    closers.push(() => mongoose.disconnect());
    const db = mongoose.connection;
    // The demo's own throwaway logins, so --serve needs no password printed.
    const signIn = async (key, index) => {
      const { key: _key, label: _label, profileId, ...fields } = DEMO_ACCOUNTS.find((account) => account.key === key);
      const registered = await http('POST', '/api/user/register', { body: { ...fields, phone: `+91 90000 2000${index}`, dateOfBirth: '2000-01-15', skills: [] } });
      if (registered.status >= 300) throw new Error(`register answered ${registered.status}`);
      const mail = await standIn.waitFor(fields.email);
      const token = new URL(mail.link).searchParams.get('token');
      // The mail can leave before its hash is stored, so a first refusal is tried again.
      let verified = await http('POST', '/api/user/verify-email', { body: { token } });
      for (let tries = 0; verified.status >= 300 && tries < 10; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        verified = await http('POST', '/api/user/verify-email', { body: { token } });
      }
      if (verified.status >= 300) throw new Error(`verifying ${key} answered ${verified.status}`);
      await db.collection('users').updateOne({ email: fields.email }, { $set: { profileId } });
      const login = await http('POST', '/api/user/login', { body: { profileId, password: fields.password } });
      if (login.status !== 200) throw new Error(`login answered ${login.status}`);
      return login.cookie;
    };
    // A company may post only once an admin has approved it, as in the demo seed.
    const admin = await signIn('admin', 3);
    await runCreateAdmin({ argv: ['--apply'], env: { MONGODB_URI: mongoUri, ADMIN_EMAILS: DEMO_ACCOUNTS.find((account) => account.key === 'admin').email }, log: () => {} });
    const company = await signIn('company', 1);
    const student = await signIn('asha', 2);
    const companyId = String((await db.collection('users').findOne({ email: DEMO_ACCOUNTS.find((account) => account.key === 'company').email }, { projection: { _id: 1 } }))._id);
    const approved = await http('PATCH', `/api/admin/companies/${companyId}`, { body: { decision: 'approve' }, cookie: admin });
    if (approved.status !== 200) throw new Error(`approving the company answered ${approved.status}`);

    const report = async (label, run, judge) => {
      const sandboxesBefore = meter.counts().sandboxes;
      const started = Date.now();
      const answer = await run();
      const seconds = (Date.now() - started) / 1000;
      const sandboxes = meter.counts().sandboxes - sandboxesBefore;
      if (sandboxes) billedSeconds += seconds;
      const verdict = await judge(answer);
      if (!verdict.ok) failures += 1;
      console.log(`${verdict.ok ? 'PASS' : 'FAIL'} ${label.padEnd(36)} HTTP ${answer.status} ${seconds.toFixed(1).padStart(5)} s  sandboxes ${sandboxes}  ${verdict.note ?? ''}`);
      return answer;
    };

    const drafts = demoDrafts(root);
    const byKind = (kind) => drafts.find((draft) => draft.kind === kind);
    const posted = {};
    const publish = async (key, draft) => {
      const { url, body } = buildCreateRequest({ ...draft, attempts: '8' }, { isMentor: false });
      const created = await report(`${key}: publish`, () => http('POST', url, { body, cookie: company }),
        (answer) => ({ ok: answer.status === 201, note: answer.json.error ?? '' }));
      if (created.status !== 201) return null;
      const id = String(created.json.problem._id);
      const share = (await http('GET', `/api/problems/${id}/share`, { cookie: company })).json;
      const stored = await db.collection('problems').findOne({ _id: new mongoose.Types.ObjectId(id) });
      // What a student is given must hold neither a hidden result nor the solution.
      const secrets = (stored.testCases ?? []).filter((testCase) => testCase.hidden).flatMap((testCase) => [testCase.expectedOutput, testCase.input])
        .concat(draft.referenceSolution, (draft.files ?? []).filter((file) => file.solution !== file.content).map((file) => file.solution), draft.rubric)
        .filter((value) => value && value.trim().length > 3)
        .map((value) => JSON.stringify(value).slice(1, -1));
      await report(`${key}: student view hides the key`, () => http('GET', `/api/challenges/${share.shareCode}`, { cookie: student }),
        (answer) => {
          // The read-only files are part of the task: a result can be a word found in them.
          const shown = JSON.stringify({ ...answer.json.problem, dataFiles: undefined });
          const leaked = secrets.filter((value) => shown.includes(value)).length + (/"correct"|quizKey/.test(answer.text) ? 1 : 0);
          return { ok: answer.status === 200 && leaked === 0, note: `${secrets.length} secrets looked for, ${leaked} found` };
        });
      posted[key] = { id, draft, url: share.url };
      return id;
    };
    const attempts = async (id) => {
      const found = await db.collection('submissions').findOne({ problemId: new mongoose.Types.ObjectId(id) }, { projection: { attempts: 1 } });
      return found?.attempts?.length ?? 0;
    };
    const submit = (id, code, language) => http('POST', '/api/submissions/create', { body: { problemId: id, code, language }, cookie: student });
    const graded = (label, id, code, language, expected) => report(label, () => submit(id, code, language), (answer) => {
      const score = answer.json.correctnessScore;
      const verdicts = (answer.json.testResults ?? []).map((result) => result.verdict).join(',');
      return { ok: answer.status === 201 && (expected === 'pass' ? score === 1 : score < 1), note: `score ${score} [${verdicts}]` };
    });

    // ---- Templates that run in the sandbox -----------------------------------
    const sandboxed = { project_task: byKind('project_task'), project_node: NODE_PROJECT, devops: byKind('devops'), data_science: byKind('data_science') };
    for (const [key, draft] of Object.entries(sandboxed)) {
      if (!wanted(key)) continue;
      if (publishOnly) { await publish(key, draft); continue; }
      await report(`${key}: check my solution`, () => http('POST', '/api/problems/verify-tests', { body: buildVerifyRequest(draft), cookie: company }),
        (answer) => ({ ok: answer.status === 200 && answer.json.allPassed === true, note: answer.json.error ?? '' }));
      const id = await publish(key, draft);
      if (!id) continue;
      await graded(`${key}: correct passes`, id, solutionOf(draft), draft.language, 'pass');
      if (key !== 'project_node') await graded(`${key}: wrong fails`, id, wrongAnswer(key, draft), draft.language, 'fail');
      await graded(`${key}: starting code fails`, id, startingCode(draft), draft.language, 'fail');
    }
    if (posted.devops && !publishOnly) {
      await report('devops: Run shows the visible check', () => http('POST', '/api/submissions/run', { body: { problemId: posted.devops.id, code: solutionOf(posted.devops.draft), language: 'shell' }, cookie: student }),
        (answer) => ({ ok: answer.status === 200 && answer.json.testResults?.length === 1 && answer.json.testResults[0].passed === true }));
    }
    const big = largeDataset();
    const { rows, ...bigDraft } = big;
    if (wanted('data at limit') && await publish('data at limit', bigDraft)) {
      const stored = await db.collection('problems').findOne({ _id: new mongoose.Types.ObjectId(posted['data at limit'].id) });
      const ok = stored.testCases[0].expectedOutput.trim() === String(rows);
      if (!ok) failures += 1;
      console.log(`${ok ? 'PASS' : 'FAIL'} data at limit: whole file was read`);
    }

    // ---- Templates with no sandbox -------------------------------------------
    const quizId = wanted('multiple_choice') ? await publish('multiple_choice', byKind('multiple_choice')) : null;
    const writtenId = wanted('written') ? await publish('written', byKind('written')) : null;
    const answer = (id, body) => http('POST', '/api/submissions/create', { body: { problemId: id, ...body }, cookie: student });

    // ---- E2B unreachable from here on: nothing can be created -----------------
    const sandboxesUsed = meter.counts().sandboxes;
    await meter.close();
    meterOpen = false;
    for (const key of ['project_task', 'devops', 'data_science']) {
      if (!posted[key]) continue;
      const { id, draft } = posted[key];
      const before = await attempts(id);
      await report(`${key}: outage is 503, no attempt`, () => submit(id, solutionOf(draft), draft.language),
        async (response) => ({ ok: response.status === 503 && (await attempts(id)) === before, note: `${response.json.code ?? ''} attempts ${before} -> ${await attempts(id)}` }));
    }
    const { url, body } = buildCreateRequest({ ...byKind('devops'), title: 'Posted during an outage' }, { isMentor: false });
    if (wanted('devops')) await report('devops: outage publishes nothing', () => http('POST', url, { body, cookie: company }),
      async (response) => ({ ok: response.status === 503 && (await db.collection('problems').countDocuments({ title: body.title })) === 0 }));
    if (quizId) {
      await report('multiple_choice: graded without E2B', () => answer(quizId, { answers: [1, 0, 1] }),
        (response) => ({ ok: response.status === 201 && response.json.submission?.correctnessScore === 1, note: `score ${response.json.submission?.correctnessScore}` }));
    }
    if (writtenId) {
      await report('written: accepted without E2B', () => answer(writtenId, { content: 'Give each entry a time to live and drop it when it is next read.' }),
        (response) => ({ ok: response.status === 201 }));
    }

    console.log(`Sandboxes created: ${sandboxesUsed} (cap ${cap}). Requests that used them took ${billedSeconds.toFixed(0)} s in all.`);
    if (failures) {
      console.log(`${failures} FAILED. Runner lines from the app log:\n${logs.join('').split('\n').filter((line) => line.startsWith('[runner]')).slice(-10).join('\n')}`);
      process.exitCode = 1;
    } else console.log('ALL PASSED');

    if (process.argv.includes('--serve')) {
      console.log(`Serving on http://localhost:${PORT} with the demo company and student logins. E2B is off. Stop this process to end.`);
      for (const [key, { url: link }] of Object.entries(posted)) console.log(`  ${key}: ${link}`);
      await new Promise((resolve) => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
    }
  } finally {
    if (app?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
      else app.kill('SIGTERM');
    }
    for (const close of closers.reverse()) await close().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
