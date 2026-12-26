/**
 * Real E2B through the app's own submit route, for all nine languages. Opt-in:
 * every submission is one billed sandbox. It builds and starts the app on a
 * throwaway database on this machine (the local demo's pieces), so no real
 * database, mail sender or model is reachable.
 *
 *   node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/language-smoke.mjs --allow --keys .env.local
 *
 *   --keys <file>     env file to read E2B_API_KEY and E2B_TEMPLATE from (nothing else is read)
 *   --skip-build      start the last production build again
 *   --only <a,b>      only these, as language or language:kind (kind: correct, wrong+loop, starter, compile)
 *   --max <n>         refuse to create more than n sandboxes (default: one per submission)
 *
 * For each language: a correct solution passes, a wrong one fails, an endless
 * loop is cut off, the starter code fails and a compile error is reported. The
 * four ported languages use a pilot problem for the correct and starter runs.
 * Then E2B is made unreachable, and every language must be answered 503 with no
 * attempt used. It prints verdicts, timings and the sandbox count only.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { CHALLENGE_LANGUAGES } from '../lib/challengeLanguages.ts';
import { generateShareCode } from '../lib/shareCode.ts';
import { FALLBACK_STARTER } from '../lib/starterCode.ts';
import Problem from '../models/problem.ts';
import { assertDemoShell, DEMO_DATABASE, demoAppEnv, readKeys } from './demo/env.mjs';
import { startEmailStandIn, startMeter } from './demo/services.mjs';
import { PORT_EXTENSIONS, readPort } from './problem-library/verify-ports.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const PORT = 3300;
const MONGO_PORT = 27393;
const BASE = `http://127.0.0.1:${PORT}`;
const PILOT = 'nlp-stopword-filter';

/** Read an integer, print twice it. Each entry: [correct, wrong for small n and endless for large n, does not compile]. */
export const PROGRAMS = {
  python: [
    'n = int(input())\nprint(n * 2)\n',
    'n = int(input())\nif n < 10:\n    print(-1)\nelse:\n    while True:\n        pass\n',
    'def (\n',
  ],
  java: [
    'import java.util.*;\npublic class Main { public static void main(String[] a) { int n = new Scanner(System.in).nextInt(); System.out.println(n * 2); } }\n',
    'import java.util.*;\npublic class Main { public static void main(String[] a) { int n = new Scanner(System.in).nextInt(); if (n < 10) System.out.println(-1); else while (true) {} } }\n',
    'public class Main { public static void main(String[] a) { int n = "x"; } }\n',
  ],
  c: [
    '#include <stdio.h>\nint main(void) { int n; scanf("%d", &n); printf("%d\\n", n * 2); return 0; }\n',
    '#include <stdio.h>\nint main(void) { int n; scanf("%d", &n); if (n < 10) puts("-1"); else for (;;) {} return 0; }\n',
    'int main( { return 0; }\n',
  ],
  cpp: [
    '#include <iostream>\nint main() { int n; std::cin >> n; std::cout << n * 2 << std::endl; }\n',
    '#include <iostream>\nint main() { int n; std::cin >> n; if (n < 10) std::cout << -1 << std::endl; else { volatile int spin = 1; while (spin) {} } }\n',
    'int main( { return 0; }\n',
  ],
  rust: [
    'fn main() { let mut s = String::new(); std::io::stdin().read_line(&mut s).unwrap(); let n: i64 = s.trim().parse().unwrap(); println!("{}", n * 2); }\n',
    'fn main() { let mut s = String::new(); std::io::stdin().read_line(&mut s).unwrap(); let n: i64 = s.trim().parse().unwrap(); if n < 10 { println!("-1"); } else { loop {} } }\n',
    'fn main() { let n: i32 = "x"; }\n',
  ],
  javascript: [
    'const n = Number(require("fs").readFileSync(0, "utf8"));\nconsole.log(n * 2);\n',
    'const n = Number(require("fs").readFileSync(0, "utf8"));\nif (n < 10) console.log(-1); else for (;;) {}\n',
    'this is not a program {\n',
  ],
  typescript: [
    'import * as fs from "fs";\nconst n: number = Number(fs.readFileSync(0, "utf8"));\nconsole.log(n * 2);\n',
    'import * as fs from "fs";\nconst n: number = Number(fs.readFileSync(0, "utf8"));\nif (n < 10) console.log(-1); else for (;;) {}\n',
    'const n: number = "x";\nconsole.log(n);\n',
  ],
  go: [
    'package main\nimport "fmt"\nfunc main() { var n int; fmt.Scan(&n); fmt.Println(n * 2) }\n',
    'package main\nimport "fmt"\nfunc main() { var n int; fmt.Scan(&n); if n < 10 { fmt.Println(-1) } else { for {} } }\n',
    'package main\nfunc main() { var n int = "x"; _ = n }\n',
  ],
  csharp: [
    'class Program { static void Main() { var n = int.Parse(System.Console.ReadLine()); System.Console.WriteLine(n * 2); } }\n',
    'class Program { static void Main() { var n = int.Parse(System.Console.ReadLine()); if (n < 10) System.Console.WriteLine(-1); else while (true) {} } }\n',
    'class Program { static void Main() { int n = "x"; } }\n',
  ],
};

const DOUBLE_CASES = [
  { input: '1', expectedOutput: '2', hidden: false },
  { input: '21', expectedOutput: '42', hidden: true },
];

const KINDS = ['correct', 'wrong+loop', 'starter', 'compile'];

/** What one graded answer has to look like. Python has no compile step, so its syntax error is a runtime one. */
export function judged(kind, language, verdicts) {
  if (verdicts.length === 0) return false;
  const all = (wanted) => verdicts.every((verdict) => verdict === wanted);
  if (kind === 'correct') return all('passed');
  if (kind === 'starter') return !verdicts.includes('passed');
  if (kind === 'compile') return all(language === 'python' ? 'runtime_error' : 'compilation_error');
  return verdicts[0] === 'wrong_answer' && verdicts[1] === 'time_limit_exceeded';
}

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
  return {
    status: response.status,
    json: await response.json().catch(() => ({})),
    cookie: response.headers.getSetCookie().map((entry) => entry.split(';')[0]).join('; '),
  };
}

async function main() {
  if (!process.argv.includes('--allow')) throw new Error('Pass --allow after approving real E2B sandbox use (it is billed).');
  assertDemoShell(process.env);
  const keyFile = flag('--keys');
  const { values } = readKeys(keyFile ? [keyFile] : [], ['E2B_API_KEY', 'E2B_TEMPLATE']);
  if (!values.E2B_API_KEY) throw new Error('E2B_API_KEY was not found. Pass --keys <env file>.');

  const only = flag('--only')?.split(',');
  const submissions = CHALLENGE_LANGUAGES.flatMap((language) => KINDS.map((kind) => ({ language, kind })))
    .filter(({ language, kind }) => !only || only.includes(language) || only.includes(`${language}:${kind}`));
  const cap = flag('--max') === undefined ? submissions.length : Number(flag('--max'));

  const closers = [];
  let app;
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
        RESEND_API_KEY: 'language-smoke-no-mail-is-sent',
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
    const users = mongoose.connection.collection('users');
    const password = `Smoke-${randomBytes(12).toString('hex')}-7`;
    const signUp = async (role, email, index) => {
      const registered = await http('POST', '/api/user/register', {
        body: { role, email, password, username: `Smoke ${role}`, collegeId: 'SMOKE', collegeName: 'Smoke College', phone: `+91 90000 1000${index}`, dateOfBirth: '2000-01-15', skills: [] },
      });
      if (registered.status >= 300) throw new Error(`register answered ${registered.status}`);
      const mail = await standIn.waitFor(email);
      await http('POST', '/api/user/verify-email', { body: { token: new URL(mail.link).searchParams.get('token') } });
      return users.findOne({ email });
    };
    const company = await signUp('hiring_manager', 'smoke-company@tacet.test', 1);
    const student = await signUp('student', 'smoke-student@smoke.edu', 2);
    const login = await http('POST', '/api/user/login', { body: { profileId: student.profileId, password } });
    if (login.status !== 200) throw new Error(`login answered ${login.status}`);
    const cookie = login.cookie;

    const post = async (fields) => {
      const problem = await Problem.create({
        company: 'TACET', difficulty: 'Easy', status: 'open', problemFormat: 'coding', visibility: 'restricted', maxAttempts: 10,
        postedBy: company._id, postedByRole: 'hiring_manager', shareCode: generateShareCode(), ...fields,
      });
      const opened = await http('GET', `/api/challenges/${problem.shareCode}`, { cookie });
      if (opened.status !== 200) throw new Error(`opening a challenge link answered ${opened.status}`);
      return String(problem._id);
    };
    const doubles = {};
    for (const language of CHALLENGE_LANGUAGES) {
      doubles[language] = await post({
        title: `Double it (${language})`, description: 'Read an integer and print twice it.',
        language, enabledLanguages: [language], testCases: DOUBLE_CASES, starterCode: { [language]: FALLBACK_STARTER[language] },
      });
    }
    const pilot = JSON.parse(readFileSync(path.join(root, 'problems', 'pilot', `${PILOT}.json`), 'utf8'));
    const ported = Object.keys(PORT_EXTENSIONS).filter((language) => pilot.starterCode[language]);
    const pilotId = await post({
      title: pilot.title, description: pilot.statement,
      language: 'python', enabledLanguages: Object.keys(pilot.starterCode), testCases: pilot.testCases, starterCode: pilot.starterCode,
    });

    const attemptsOn = async (problemId) => {
      const found = await mongoose.connection.collection('submissions').findOne({ problemId: new mongoose.Types.ObjectId(problemId), studentId: student._id }, { projection: { attempts: 1 } });
      return found?.attempts?.length ?? 0;
    };
    const request = ({ language, kind }) => {
      const onPilot = ported.includes(language) && (kind === 'correct' || kind === 'starter');
      const [correct, wrong, broken] = PROGRAMS[language];
      const code = {
        correct: onPilot ? readPort(PILOT, language).reference : correct,
        'wrong+loop': wrong,
        starter: onPilot ? pilot.starterCode[language] : FALLBACK_STARTER[language],
        compile: broken,
      }[kind];
      return { problemId: onPilot ? pilotId : doubles[language], code, language };
    };

    let failures = 0;
    for (const submission of submissions) {
      const body = request(submission);
      const before = await attemptsOn(body.problemId);
      const started = Date.now();
      const answer = await http('POST', '/api/submissions/create', { body, cookie });
      const verdicts = (answer.json.testResults ?? []).map((result) => result.verdict);
      const used = (await attemptsOn(body.problemId)) - before;
      const ok = answer.status === 201 && judged(submission.kind, submission.language, verdicts) && used === 1;
      if (!ok) failures += 1;
      const counts = Object.entries(verdicts.reduce((total, verdict) => ({ ...total, [verdict]: (total[verdict] ?? 0) + 1 }), {})).map(([verdict, n]) => `${verdict} x${n}`).join(', ');
      console.log(`${ok ? 'PASS' : 'FAIL'} ${submission.language.padEnd(10)} ${submission.kind.padEnd(10)} HTTP ${answer.status} ${((Date.now() - started) / 1000).toFixed(1).padStart(5)} s  ${counts || answer.json.code || answer.json.error}${body.problemId === pilotId ? `  [${PILOT}]` : ''}`);
    }
    console.log(`Sandboxes created: ${meter.counts().sandboxes} for ${submissions.length} submissions.`);

    // E2B unreachable from here on: nothing can be created, so these cost nothing.
    await meter.close();
    meterOpen = false;
    for (const language of CHALLENGE_LANGUAGES.filter((name) => !only || only.some((entry) => entry.split(':')[0] === name))) {
      const body = { problemId: doubles[language], code: PROGRAMS[language][0], language };
      const before = await attemptsOn(body.problemId);
      const started = Date.now();
      const answer = await http('POST', '/api/submissions/create', { body, cookie });
      const used = (await attemptsOn(body.problemId)) - before;
      const ok = answer.status === 503 && used === 0;
      if (!ok) failures += 1;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${language.padEnd(10)} outage     HTTP ${answer.status} ${((Date.now() - started) / 1000).toFixed(1).padStart(5)} s  ${answer.json.code ?? ''}, attempts used ${used}`);
    }
    if (failures) {
      console.log(`${failures} FAILED. Runner lines from the app log:\n${logs.join('').split('\n').filter((line) => line.startsWith('[runner]')).slice(-10).join('\n')}`);
      process.exitCode = 1;
    } else console.log('ALL PASSED');
  } finally {
    if (app?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
      else app.kill('SIGTERM');
    }
    for (const close of closers.reverse()) await close().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
