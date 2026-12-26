import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createE2bRunner } from '../lib/runner/e2b.ts';
import { createSandboxGate } from '../lib/runner/gate.ts';
import { RunnerError, RUNNER_LIMITS, runnerErrorBody, runVerdict, sandboxTimeoutMs } from '../lib/runner/policy.ts';
import { testRunnerUrl } from '../lib/runner/testRunner.ts';

/**
 * A stand-in for an E2B sandbox. It keeps an in-memory file system and
 * interprets the two scripts the runner writes (compile.sh and case.sh) the way
 * bash would, deciding the program's behaviour from markers in its source:
 * ECHO prints stdin, LOOP never ends, FLOOD prints more than the output cap,
 * CRASH exits 1, COMPILE_FAIL fails to compile.
 */
function fakeSandboxFactory({ createFailures = [], onCreate, onRead, onRun } = {}) {
  const created = [];
  const failures = [...createFailures];
  async function createSandbox(options) {
    if (failures.length) throw failures.shift();
    const files = new Map();
    const commands = [];
    const sandbox = {
      options,
      files: {
        write: async (path, data) => { files.set(path, String(data)); },
        read: async (path) => {
          onRead?.(path);
          if (!files.has(path)) throw Object.assign(new Error('missing ' + path), { name: 'FileNotFoundError' });
          return files.get(path);
        },
      },
      commands: {
        run: async (cmd, opts) => {
          commands.push({ cmd, opts });
          const answer = onRun?.(cmd);
          if (answer) return answer;
          const dirMatch = cmd.match(/(?:compile|case)\.sh (p\d+)/);
          if (!dirMatch) throw new Error('unexpected command ' + cmd);
          const dir = `/tmp/tacet/${dirMatch[1]}`;
          const source = [...files.entries()].find(([path]) => path.startsWith(dir + '/') && /\/[Mm]ain\.[a-z]+$/.test(path))?.[1] ?? '';
          if (cmd.includes('compile.sh')) {
            if (source.includes('COMPILE_FAIL')) {
              files.set(`${dir}/compile.log`, 'main.c:1: error: expected ;');
              throw Object.assign(new Error('exit status 1'), { name: 'CommandExitError', exitCode: 1, stdout: '', stderr: '' });
            }
            files.set(`${dir}/compile.log`, '');
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          const match = cmd.match(/case\.sh p\d+ (\d+)/);
          if (!match) throw new Error('unexpected command ' + cmd);
          const id = match[1];
          const stdin = files.get(`/tmp/tacet/cases/${id}.in`) ?? '';
          let code = 0;
          let ms = 12;
          let out = '';
          let err = '';
          if (source.includes('LOOP')) { code = 137; ms = RUNNER_LIMITS.timeLimitMs + 3; }
          else if (source.includes('FLOOD')) { code = 153; out = 'x'.repeat(RUNNER_LIMITS.maxOutputBytes); }
          else if (source.includes('CRASH')) { code = 1; err = 'Traceback: boom'; }
          else if (source.includes('ECHO')) { out = stdin; }
          else { out = 'wrong\n'; }
          files.set(`/tmp/tacet/cases/${id}.out`, out);
          files.set(`/tmp/tacet/cases/${id}.err`, err);
          return { exitCode: 0, stdout: `${code} ${ms}\n`, stderr: '' };
        },
      },
      killed: false,
      kill: async () => { sandbox.killed = true; return true; },
      fileMap: files,
      commandLog: commands,
    };
    created.push(sandbox);
    onCreate?.(sandbox);
    return sandbox;
  }
  return { createSandbox, created };
}

const noWait = { sleep: async () => {}, now: () => 0 };
const freeGate = () => createSandboxGate({ maxConcurrent: 4, maxWaiting: 4, minIntervalMs: 0, ...noWait });

function runnerWith(fake, extra = {}) {
  return createE2bRunner({ createSandbox: fake.createSandbox, gate: freeGate(), apiKey: 'test-only-e2b-key', template: 'tacet-runner', ...noWait, ...extra });
}

test('every sandbox is created with internet access turned off', async () => {
  const fake = fakeSandboxFactory();
  await runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: 'a' }] });
  assert.equal(fake.created.length, 1);
  assert.equal(fake.created[0].options.allowInternetAccess, false, 'allowInternetAccess must be false');
  assert.equal(fake.created[0].options.template, 'tacet-runner');
});

test('the sandbox has a hard timeout as a backstop, bounded by the number of cases', async () => {
  const fake = fakeSandboxFactory();
  const programs = Array.from({ length: 3 }, () => ({ code: 'ECHO', stdin: 'a' }));
  await runnerWith(fake).runTests({ language: 'c', programs });
  const timeoutMs = fake.created[0].options.timeoutMs;
  assert.equal(timeoutMs, sandboxTimeoutMs(3));
  assert.ok(timeoutMs >= 3 * RUNNER_LIMITS.timeLimitMs, 'the backstop must outlast the per-test limits');
  assert.ok(sandboxTimeoutMs(10_000) <= RUNNER_LIMITS.maxSandboxLifetimeMs, 'the backstop is capped');
});

test('one sandbox per submission, reused for every test case, killed afterwards', async () => {
  const fake = fakeSandboxFactory();
  const results = await runnerWith(fake).runTests({
    language: 'python',
    programs: [{ code: 'ECHO', stdin: 'one' }, { code: 'ECHO', stdin: 'two' }, { code: 'ECHO', stdin: 'three' }],
  });
  assert.equal(fake.created.length, 1);
  assert.equal(fake.created[0].killed, true);
  assert.deepEqual(results.map((r) => r.stdout), ['one', 'two', 'three']);
  assert.deepEqual(results.map((r) => runVerdict(r, true)), ['passed', 'passed', 'passed']);
});

test('the per-test limit is enforced inside the sandbox and the command has its own backstop', async () => {
  const fake = fakeSandboxFactory();
  await runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] });
  const caseScript = fake.created[0].fileMap.get('/tmp/tacet/case.sh');
  assert.match(caseScript, /timeout -s KILL 5s/, 'the 5 s limit is applied by the sandbox itself');
  assert.match(caseScript, /ulimit -f/, 'output files are size-limited inside the sandbox');
  const caseCommand = fake.created[0].commandLog.find((c) => c.cmd.includes('case.sh'));
  assert.ok(caseCommand.opts.timeoutMs > RUNNER_LIMITS.timeLimitMs && caseCommand.opts.timeoutMs <= RUNNER_LIMITS.timeLimitMs + 10_000);
});

test('a wrong answer runs cleanly and fails the comparison', async () => {
  const fake = fakeSandboxFactory();
  const [result] = await runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'print(1)', stdin: 'x' }] });
  assert.equal(result.exitCode, 0);
  assert.equal(result.timedOut, false);
  assert.equal(runVerdict(result, result.stdout === 'expected'), 'wrong_answer');
});

test('an infinite loop is reported as timed out and never passes', async () => {
  const fake = fakeSandboxFactory();
  const [result] = await runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'LOOP', stdin: '' }] });
  assert.equal(result.timedOut, true);
  assert.equal(runVerdict(result, true), 'time_limit_exceeded');
  assert.equal(fake.created[0].killed, true);
});

test('a compile error is reported on every case without running any of them', async () => {
  const fake = fakeSandboxFactory();
  const results = await runnerWith(fake).runTests({
    language: 'c',
    programs: [{ code: 'COMPILE_FAIL', stdin: 'a' }, { code: 'COMPILE_FAIL', stdin: 'b' }],
  });
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.equal(result.compileError, true);
    assert.match(result.stderr, /expected ;/);
    assert.equal(runVerdict(result, true), 'compilation_error');
  }
  assert.equal(fake.created[0].commandLog.filter((c) => c.cmd.includes('case.sh')).length, 0);
  assert.equal(fake.created[0].killed, true);
});

test('a runtime error keeps stderr and is not a pass', async () => {
  const fake = fakeSandboxFactory();
  const [result] = await runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'CRASH', stdin: '' }] });
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /boom/);
  assert.equal(runVerdict(result, true), 'runtime_error');
});

test('an output flood is capped and reported as an output limit', async () => {
  const fake = fakeSandboxFactory();
  const [result] = await runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'FLOOD', stdin: '' }] });
  assert.equal(result.outputLimited, true);
  assert.ok(result.stdout.length <= RUNNER_LIMITS.maxOutputBytes + 32);
  assert.equal(runVerdict(result, true), 'output_limit_exceeded');
});

test('E2B being down is a runner error, not a crash, and nothing is left running', async () => {
  const down = Object.assign(new Error('fetch failed'), { name: 'TypeError' });
  const fake = fakeSandboxFactory({ createFailures: [down, down, down, down, down] });
  await assert.rejects(
    runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] }),
    (error) => error instanceof RunnerError && error.kind === 'unavailable',
  );
});

// ------------------------------------------------ a sandbox lost part-way
// Losing the sandbox must never look like an empty output, because an empty
// output is graded as the student's wrong answer.

const sdkError = (name) => Object.assign(new Error('sandbox trouble'), { name });
const runEcho = (hooks) => runnerWith(fakeSandboxFactory(hooks)).runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: 'a' }] });
const isUnavailable = (error) => error instanceof RunnerError && error.kind === 'unavailable';

for (const file of ['.out', '.err']) {
  test(`an output that cannot be read back (${file}) is an outage, not an empty answer`, async () => {
    await assert.rejects(runEcho({ onRead: (path) => { if (path.endsWith(file)) throw sdkError('SandboxError'); } }), isUnavailable);
  });
}

test('a program that deleted its own output file is graded on nothing', async () => {
  const [result] = await runEcho({ onRead: (path) => { if (path.endsWith('.out')) throw sdkError('FileNotFoundError'); } });
  assert.equal(result.stdout, '');
  assert.equal(result.exitCode, 0);
});

test('a compile log that cannot be read back is an outage, not a compile error', async () => {
  const fake = fakeSandboxFactory({ onRead: (path) => { if (path.endsWith('compile.log')) throw sdkError('SandboxError'); } });
  await assert.rejects(runnerWith(fake).runTests({ language: 'c', programs: [{ code: 'COMPILE_FAIL', stdin: 'a' }] }), isUnavailable);
});

test('a case that outlasts its command is timed out only when the sandbox still answers', async () => {
  const late = (cmd) => { if (cmd.includes('case.sh')) throw sdkError('TimeoutError'); };
  const [result] = await runEcho({ onRun: (cmd) => { late(cmd); return { exitCode: 0, stdout: '', stderr: '' }; } });
  assert.equal(result.timedOut, true);
  assert.equal(runVerdict(result, true), 'time_limit_exceeded');

  await assert.rejects(runEcho({ onRun: (cmd) => { late(cmd); throw sdkError('TimeoutError'); } }), isUnavailable);
});

test('a case whose outcome never came back is an outage, not a clean run', async () => {
  await assert.rejects(runEcho({ onRun: (cmd) => cmd.includes('case.sh') && { exitCode: 0, stdout: '', stderr: '' } }), isUnavailable);
});

test('a program that kills the script measuring it crashed: it is not a clean run or an outage', async () => {
  const [result] = await runEcho({ onRun: (cmd) => { if (cmd.includes('case.sh')) throw Object.assign(sdkError('CommandExitError'), { exitCode: 137, stdout: '', stderr: '' }); } });
  assert.equal(result.exitCode, 137);
  assert.equal(runVerdict(result, true), 'runtime_error');
});
test('an unauthorised key is reported as such and never retried', async () => {
  const denied = Object.assign(new Error('401: Invalid API key test-only-e2b-key'), { name: 'AuthenticationError' });
  let attempts = 0;
  const fake = fakeSandboxFactory({ createFailures: [denied, denied] });
  const createSandbox = async (options) => { attempts += 1; return fake.createSandbox(options); };
  await assert.rejects(
    createE2bRunner({ createSandbox, gate: freeGate(), apiKey: 'test-only-e2b-key', template: 'tacet-runner', ...noWait })
      .runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] }),
    (error) => error instanceof RunnerError && error.kind === 'unauthorized' && !error.message.includes('test-only-e2b-key'),
  );
  assert.equal(attempts, 1);
});

test('a rate-limited creation is retried with growing backoff, then succeeds', async () => {
  const limited = () => Object.assign(new Error('429: rate limited'), { name: 'RateLimitError' });
  const fake = fakeSandboxFactory({ createFailures: [limited(), limited()] });
  const sleeps = [];
  const runner = createE2bRunner({
    createSandbox: fake.createSandbox, gate: freeGate(), apiKey: 'k', template: 'tacet-runner',
    now: () => 0, sleep: async (ms) => { sleeps.push(ms); },
  });
  const [result] = await runner.runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: 'ok' }] });
  assert.equal(result.stdout, 'ok');
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps[1] > sleeps[0], 'backoff grows: ' + sleeps.join(','));
});

test('a creation that stays rate-limited ends as rate_limited, not as a crash', async () => {
  const limited = () => Object.assign(new Error('429'), { name: 'RateLimitError' });
  const fake = fakeSandboxFactory({ createFailures: Array.from({ length: 10 }, limited) });
  await assert.rejects(
    runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] }),
    (error) => error instanceof RunnerError && error.kind === 'rate_limited',
  );
});

test('the key never reaches a log line, even when E2B echoes it back', async () => {
  const key = 'e2b_sentinel_key_value_0123456789';
  const denied = Object.assign(new Error(`401: Invalid API key ${key}`), { name: 'AuthenticationError' });
  const fake = fakeSandboxFactory({ createFailures: [denied] });
  const logged = [];
  const original = { error: console.error, warn: console.warn, log: console.log, info: console.info };
  for (const name of Object.keys(original)) console[name] = (...args) => logged.push(args.map(String).join(' '));
  try {
    await assert.rejects(createE2bRunner({ createSandbox: fake.createSandbox, gate: freeGate(), apiKey: key, template: 't', ...noWait })
      .runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] }));
  } finally {
    Object.assign(console, original);
  }
  assert.ok(logged.length > 0, 'the failure should be logged for the operator');
  assert.ok(logged.every((line) => !line.includes(key)), 'a log line contained the key');
});

test('an unsupported language is refused before any sandbox is created', async () => {
  const fake = fakeSandboxFactory();
  await assert.rejects(
    runnerWith(fake).runTests({ language: 'cobol', programs: [{ code: 'x', stdin: '' }] }),
    (error) => error instanceof RunnerError && error.kind === 'unsupported_language',
  );
  assert.equal(fake.created.length, 0);
});

test('every pilot language has compile and run commands', async () => {
  const { LANGUAGE_COMMANDS } = await import('../lib/runner/policy.ts');
  for (const language of ['python', 'java', 'c', 'cpp', 'rust', 'sql']) {
    assert.ok(LANGUAGE_COMMANDS[language], language);
    assert.ok(LANGUAGE_COMMANDS[language].run, language + ' run');
  }
  assert.match(LANGUAGE_COMMANDS.sql.run, /sqlite3/);
  assert.match(LANGUAGE_COMMANDS.python.run, /python3 -I/);
});

test('the gate spaces sandbox creations and bounds concurrency', async () => {
  let clock = 0;
  const sleeps = [];
  const gate = createSandboxGate({
    maxConcurrent: 2, maxWaiting: 10, minIntervalMs: 1000,
    now: () => clock, sleep: async (ms) => { sleeps.push(ms); clock += ms; },
  });
  let active = 0;
  let peak = 0;
  const job = () => gate.run(async () => {
    active += 1; peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
  });
  await Promise.all([job(), job(), job(), job()]);
  assert.ok(peak <= 2, 'peak ' + peak);
  assert.ok(sleeps.length >= 3, 'later creations wait their turn: ' + sleeps.join(','));
});

test('a full queue answers busy instead of growing without bound', async () => {
  const gate = createSandboxGate({ maxConcurrent: 1, maxWaiting: 1, minIntervalMs: 0, ...noWait });
  let release;
  const holding = gate.run(() => new Promise((resolve) => { release = resolve; }));
  const waiting = gate.run(async () => 'second');
  await assert.rejects(gate.run(async () => 'third'), (error) => error instanceof RunnerError && error.kind === 'busy');
  release();
  await holding;
  assert.equal(await waiting, 'second');
});

test('the test runner seam only accepts a loopback address, and HTTPS in production', () => {
  assert.equal(testRunnerUrl({}), null);
  assert.equal(testRunnerUrl({ NODE_ENV: 'test', TACET_TEST_RUNNER_URL: 'http://127.0.0.1:4000/run' }), 'http://127.0.0.1:4000/run');
  assert.equal(testRunnerUrl({ NODE_ENV: 'test', TACET_TEST_RUNNER_URL: 'http://runner.example.com/run' }), null);
  assert.equal(testRunnerUrl({ NODE_ENV: 'production', TACET_TEST_RUNNER_URL: 'http://127.0.0.1:4000/run' }), null);
  assert.equal(testRunnerUrl({ NODE_ENV: 'production', TACET_TEST_RUNNER_URL: 'https://127.0.0.1:4000/run' }), 'https://127.0.0.1:4000/run');
});

test('the runner refuses to run without E2B_API_KEY and names the variable only', async () => {
  const { runnerFromEnv } = await import('../lib/runner/index.ts');
  assert.throws(() => runnerFromEnv({ NODE_ENV: 'production' }), /E2B_API_KEY/);
  assert.throws(() => runnerFromEnv({ NODE_ENV: 'development', E2B_API_KEY: '   ' }), /E2B_API_KEY/);
  assert.ok(runnerFromEnv({ NODE_ENV: 'production', E2B_API_KEY: 'k' }));
});

test('runner settings: template, concurrency and queue come from the environment, within bounds', async () => {
  const { runnerSettings } = await import('../lib/runner/index.ts');
  assert.deepEqual(runnerSettings({}), { template: 'tacet-runner', maxConcurrent: 8, maxWaiting: 100, minIntervalMs: 1000 });
  assert.deepEqual(
    runnerSettings({ E2B_TEMPLATE: 'tacet-runner-v2', E2B_MAX_SANDBOXES: '20', E2B_QUEUE_MAX: '10', E2B_CREATE_INTERVAL_MS: '200' }),
    { template: 'tacet-runner-v2', maxConcurrent: 20, maxWaiting: 10, minIntervalMs: 200 },
  );
  // Nonsense falls back to the default rather than removing a limit.
  assert.equal(runnerSettings({ E2B_MAX_SANDBOXES: '0' }).maxConcurrent, 8);
  assert.equal(runnerSettings({ E2B_MAX_SANDBOXES: '500' }).maxConcurrent, 8);
  assert.equal(runnerSettings({ E2B_TEMPLATE: 'bad name; rm -rf' }).template, 'tacet-runner');
});

test('runCode is one case of runTests and returns the contract fields', async () => {
  const { runCodeWith } = await import('../lib/runner/index.ts');
  const fake = fakeSandboxFactory();
  const runner = runnerWith(fake);
  const result = await runCodeWith(runner, 'python', 'ECHO', 'hello', 5000);
  for (const field of ['stdout', 'stderr', 'exitCode', 'runtimeMs', 'timedOut']) assert.ok(field in result, field);
  assert.equal(result.stdout, 'hello');
});

test('no client component imports the runner or the E2B SDK, and nothing exposes the key to the browser', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const roots = ['app', 'components', 'hooks', 'lib'];
  const offenders = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') await walk(full); continue; }
      if (!/\.(tsx?|mjs|js)$/.test(entry.name)) continue;
      const text = await readFile(full, 'utf8');
      if (/NEXT_PUBLIC_E2B/.test(text)) offenders.push(full + ': NEXT_PUBLIC_E2B');
      const isClient = /^\s*['"]use client['"]/.test(text);
      if (isClient && /from ['"](e2b|@\/lib\/runner[^'"]*|[./]+runner[^'"]*)['"]/.test(text)) offenders.push(full + ': client import of the runner');
    }
  }
  for (const root of roots) await walk(root);
  const nextConfig = await readFile('next.config.js', 'utf8');
  if (/E2B/.test(nextConfig)) offenders.push('next.config.js mentions E2B (env is inlined into bundles)');
  assert.deepEqual(offenders, []);
});

test('the tacet-runner template installs a toolchain for every runner language', async () => {
  const { TOOLCHAIN_PACKAGES, TEMPLATE_NAME } = await import('./e2b-template/template.mjs');
  const { runnerSettings } = await import('../lib/runner/index.ts');
  assert.equal(TEMPLATE_NAME, runnerSettings({}).template, 'the runner defaults to the template this repo builds');
  // null: installed by its own template step, not by apt (scripts/more-languages.test.mjs).
  const needs = { python: 'python3', c: 'gcc', cpp: 'g++', java: 'default-jdk-headless', rust: null, sql: 'sqlite3', javascript: null, typescript: null, go: null, csharp: null };
  const { LANGUAGE_COMMANDS } = await import('../lib/runner/policy.ts');
  for (const language of Object.keys(LANGUAGE_COMMANDS)) {
    assert.ok(language in needs, `${language} has no known toolchain package`);
    // Rust comes from rustup, not apt; the next test covers it.
    if (needs[language]) assert.ok(TOOLCHAIN_PACKAGES.includes(needs[language]), `${language} needs ${needs[language]} in the template`);
  }
});

test('the template installs one pinned, checksum-verified Rust through rustup, minimal profile', async () => {
  const { RUST_VERSION, TOOLCHAIN_PACKAGES, template } = await import('./e2b-template/template.mjs');
  const { Template } = await import('e2b');
  const dockerfile = Template.toDockerfile(template);
  assert.match(RUST_VERSION, /^\d+\.\d+\.\d+$/, 'an explicit version, never a channel name');
  assert.ok(dockerfile.includes(`--profile minimal --default-toolchain ${RUST_VERSION} `));
  assert.ok(dockerfile.includes('/rustup/archive/'), 'the installer is pinned too');
  assert.ok(dockerfile.includes('sha256sum -c'));
  assert.ok(dockerfile.includes(' /usr/local/bin/rustc'), 'rustc is on the sandbox PATH without RUSTUP_HOME');
  assert.ok(!TOOLCHAIN_PACKAGES.includes('rustc'), "Debian's old rustc is gone");
  // Debian's rustc used to pull these in; the linker still needs them.
  for (const name of ['gcc', 'libc6-dev', 'curl', 'ca-certificates']) assert.ok(TOOLCHAIN_PACKAGES.includes(name), name);
});

test('the compile step has its own, larger file-size limit; the run limits and the output cap are unchanged', async () => {
  const fake = fakeSandboxFactory();
  await runnerWith(fake).runTests({ language: 'rust', programs: [{ code: 'ECHO', stdin: 'a' }] });
  const files = fake.created[0].fileMap;
  const compileBlocks = Number(files.get('/tmp/tacet/compile.sh').match(/ulimit -f (\d+)/)[1]);
  const runBlocks = Number(files.get('/tmp/tacet/case.sh').match(/ulimit -f (\d+)/)[1]);
  // A Rust binary is about 11.6 MB, so the old 1 MiB compile limit killed the linker.
  assert.ok(compileBlocks * 1024 >= 64 * 1024 * 1024, 'the compile limit must fit a linked Rust binary with room to spare');
  assert.equal(compileBlocks * 1024, RUNNER_LIMITS.compileMaxFileBytes);
  assert.ok(RUNNER_LIMITS.compileMaxFileBytes <= 512 * 1024 * 1024, 'and stay bounded');
  // The run step is still the 1 KiB-rounded output cap plus one block, so a flood is still caught.
  assert.equal(runBlocks, Math.ceil(RUNNER_LIMITS.maxOutputBytes / 1024) + 1);
  assert.equal(RUNNER_LIMITS.maxOutputBytes, 64 * 1024);
  assert.ok(compileBlocks > runBlocks * 1000, 'the two limits are separate');
});

test('a missing template is a configuration error, fails at once, and the log says how to build it', async () => {
  const missing = Object.assign(new Error("404: template 'tacet-runner' not found"), { name: 'SandboxError' });
  let attempts = 0;
  const fake = fakeSandboxFactory({ createFailures: [missing, missing, missing] });
  const createSandbox = async (options) => { attempts += 1; return fake.createSandbox(options); };
  const logged = [];
  const original = console.error;
  console.error = (...args) => { logged.push(args.join(' ')); };
  try {
    await assert.rejects(
      createE2bRunner({ createSandbox, gate: freeGate(), apiKey: 'k', template: 'tacet-runner', ...noWait })
        .runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] }),
      (error) => error instanceof RunnerError && error.kind === 'misconfigured',
    );
  } finally {
    console.error = original;
  }
  assert.equal(attempts, 1, 'a missing template is not retried');
  assert.ok(logged.some((line) => line.includes('scripts/e2b-template/build.mjs')), 'the operator log names the build script');
  assert.ok(!logged.join('\n').includes("template 'tacet-runner'"), 'the SDK message is still never logged');
});

test('other 404s and plain SandboxErrors are still treated as the service being down', async () => {
  const other = Object.assign(new Error('502: bad gateway'), { name: 'SandboxError' });
  const fake = fakeSandboxFactory({ createFailures: [other, other, other, other, other] });
  await assert.rejects(
    runnerWith(fake).runTests({ language: 'python', programs: [{ code: 'ECHO', stdin: '' }] }),
    (error) => error instanceof RunnerError && error.kind === 'unavailable',
  );
});

test('internet access stays off: on every sandbox, after retries, and nothing in lib turns it on', async () => {
  const limited = () => Object.assign(new Error('429'), { name: 'RateLimitError' });
  const fake = fakeSandboxFactory({ createFailures: [limited()] });
  for (const language of ['python', 'java', 'c', 'cpp', 'rust', 'sql']) {
    await runnerWith(fake).runTests({ language, programs: [{ code: 'ECHO', stdin: 'a' }] });
  }
  assert.equal(fake.created.length, 6);
  for (const sandbox of fake.created) assert.strictEqual(sandbox.options.allowInternetAccess, false);
  const source = readFileSync('lib/runner/e2b.ts', 'utf8');
  assert.doesNotMatch(source, /allowInternetAccess\s*[:=]\s*true/);
  assert.doesNotMatch(source, /allowInternetAccess\??:\s*boolean/, 'the option type stays the literal false');
  for (const file of ['lib/runner/index.ts', 'lib/runner/policy.ts', 'lib/runner/e2b.ts']) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /network-control|networkControl/, `${file} must not know about the smoke control`);
  }
});

// ---------------------------------------------- a sandbox that never answers
// E2B can accept a connection and say nothing. The SDK waits 60 s for each
// request, and creation was tried five times, so a student waited minutes.

const never = () => new Promise(() => {});
const HANG_MS = 20;
const oneProgram = { language: 'python', programs: [{ code: 'ECHO', stdin: 'a' }] };

/** A clock that moves only when a request or a back-off takes time. */
function fakeClock() {
  let at = 0;
  return { now: () => at, sleep: async (ms) => { at += ms; }, spend: (ms) => { at += ms; } };
}

test('a named limit on each request is short, and the whole creation has a budget under a minute', () => {
  assert.ok(RUNNER_LIMITS.requestTimeoutMs >= 5_000 && RUNNER_LIMITS.requestTimeoutMs <= 15_000);
  assert.ok(RUNNER_LIMITS.createBudgetMs >= RUNNER_LIMITS.requestTimeoutMs && RUNNER_LIMITS.createBudgetMs <= 30_000);
});

test('a creation that never answers is given up and reported as an outage that used nothing', async () => {
  const error = await runnerWith({ createSandbox: never }, { requestTimeoutMs: HANG_MS, findAndKill: async () => {} })
    .runTests(oneProgram).then(() => null, (reason) => reason);
  assert.ok(isUnavailable(error), String(error));
  const { status, body, retryAfter } = runnerErrorBody(error);
  assert.equal(status, 503);
  assert.match(body.error, /nothing was used up/i);
  assert.match(body.error, /try again/i);
  assert.ok(retryAfter);
});

test('a full hang stops retrying inside the budget instead of running all five attempts', async () => {
  const clock = fakeClock();
  let attempts = 0;
  const createSandbox = async () => {
    attempts += 1;
    clock.spend(RUNNER_LIMITS.requestTimeoutMs);
    throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
  };
  await assert.rejects(runnerWith({ createSandbox }, { ...clock, findAndKill: async () => {} }).runTests(oneProgram), isUnavailable);
  assert.ok(attempts >= 1 && attempts < 5, `${attempts} attempts`);
  assert.ok(clock.now() <= RUNNER_LIMITS.createBudgetMs, `${clock.now()} ms`);
});

test('quick rate limits still get all five attempts', async () => {
  const clock = fakeClock();
  let attempts = 0;
  const createSandbox = async () => { attempts += 1; throw Object.assign(new Error('429'), { name: 'RateLimitError' }); };
  await assert.rejects(runnerWith({ createSandbox }, clock).runTests(oneProgram), (error) => error.kind === 'rate_limited');
  assert.equal(attempts, 5);
});

test('every request to E2B carries the limit', async () => {
  const asked = [];
  const fake = fakeSandboxFactory();
  const createSandbox = async (options) => {
    asked.push(['create', options.requestTimeoutMs]);
    const sandbox = await fake.createSandbox(options);
    const { write, read } = sandbox.files;
    const { run } = sandbox.commands;
    const { kill } = sandbox;
    sandbox.files.write = (path, data, opts) => { asked.push(['write', opts?.requestTimeoutMs]); return write(path, data); };
    sandbox.files.read = (path, opts) => { asked.push(['read', opts?.requestTimeoutMs]); return read(path); };
    sandbox.commands.run = (cmd, opts) => { asked.push(['run', opts?.requestTimeoutMs]); return run(cmd, opts); };
    sandbox.kill = (opts) => { asked.push(['kill', opts?.requestTimeoutMs]); return kill(); };
    return sandbox;
  };
  await runnerWith({ createSandbox }).runTests(oneProgram);
  assert.deepEqual([...new Set(asked.map(([name]) => name))].sort(), ['create', 'kill', 'read', 'run', 'write']);
  assert.ok(asked.every(([, ms]) => ms === RUNNER_LIMITS.requestTimeoutMs), JSON.stringify(asked));
});

for (const [what, hang] of [
  ['a file write', (sandbox) => { sandbox.files.write = never; }],
  ['an output read', (sandbox) => { sandbox.files.read = never; }],
]) {
  test(`${what} that never answers ends as an outage and the sandbox is killed`, async () => {
    const fake = fakeSandboxFactory({ onCreate: hang });
    await assert.rejects(runnerWith(fake, { requestTimeoutMs: HANG_MS }).runTests(oneProgram), isUnavailable);
    assert.equal(fake.created[0].killed, true);
  });
}

test('a command that never answers ends as an outage, whatever the SDK does, and the sandbox is killed', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = fakeSandboxFactory({ onCreate: (sandbox) => { sandbox.commands.run = never; } });
  let ended = null;
  runnerWith(fake).runTests(oneProgram).then(() => { ended = 'finished'; }, (error) => { ended = error; });
  // Ten minutes of pretend time, far past every limit.
  for (let turn = 0; turn < 10 && !ended; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
    context.mock.timers.tick(60_000);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(ended && isUnavailable(ended), String(ended));
  assert.equal(fake.created[0].killed, true);
});

test('a kill that never answers does not hold back a finished result', async () => {
  const fake = fakeSandboxFactory({ onCreate: (sandbox) => { sandbox.kill = never; } });
  const [result] = await runnerWith(fake, { requestTimeoutMs: HANG_MS }).runTests(oneProgram);
  assert.equal(result.stdout, 'a');
});

test('a sandbox that turns up after we gave up on it is killed', async () => {
  const fake = fakeSandboxFactory();
  const createSandbox = async (options) => { await new Promise((resolve) => setTimeout(resolve, HANG_MS * 4)); return fake.createSandbox(options); };
  await assert.rejects(
    runnerWith({ createSandbox }, { requestTimeoutMs: HANG_MS, maxCreateAttempts: 1, findAndKill: async () => {} }).runTests(oneProgram),
    isUnavailable,
  );
  await new Promise((resolve) => setTimeout(resolve, HANG_MS * 8));
  assert.equal(fake.created[0].killed, true);
});

test('a creation we gave up on is looked for by its own mark and killed, without making the student wait', async () => {
  const marks = [];
  const looked = [];
  const createSandbox = (options) => { marks.push(options.metadata.run); return never(); };
  await assert.rejects(
    runnerWith({ createSandbox }, { requestTimeoutMs: HANG_MS, maxCreateAttempts: 1, findAndKill: (metadata) => { looked.push(metadata); return never(); } }).runTests(oneProgram),
    isUnavailable,
  );
  assert.equal(looked.length, 1);
  assert.ok(marks[0], 'each creation is marked');
  assert.equal(looked[0].run, marks[0]);
});

test('a case that timed out leaves no check script behind for the next one', async () => {
  const fake = fakeSandboxFactory({
    onRun: (cmd) => {
      if (cmd.includes('case.sh p0')) throw sdkError('TimeoutError');
      return cmd.includes('case.sh') ? undefined : { exitCode: 0, stdout: '', stderr: '' };
    },
  });
  const program = { code: 'print(1)', stdin: '', files: [{ path: 'a.py', content: '' }] };
  await runnerWith(fake).runTests({ language: 'python_project', programs: [program, program] });
  assert.ok(fake.created[0].commandLog.some((entry) => entry.cmd === 'rm -rf /tmp/tacet/p0'));
});
