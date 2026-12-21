import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { e2bSmokeCases, estimateCostUsd, judgeSmokeCase, runE2bSmoke } from './e2b-smoke.mjs';

const clean = (stdout, extra = {}) => ({ stdout, stderr: '', exitCode: 0, runtimeMs: 20, timedOut: false, outputLimited: false, compileError: false, ...extra });

test('the smoke refuses to run without --allow and a key, before any sandbox is created', async () => {
  let called = false;
  const run = async () => { called = true; return []; };
  await assert.rejects(runE2bSmoke({ argv: [], env: { E2B_API_KEY: 'k' }, run }), /--allow/);
  await assert.rejects(runE2bSmoke({ argv: ['--allow'], env: {}, run }), /E2B_API_KEY/);
  assert.equal(called, false);
});

test('the smoke covers pass, wrong answer, infinite loop, compile error, network and every runner language', () => {
  const names = e2bSmokeCases.map((c) => c.name);
  for (const name of ['pass', 'wrong-answer', 'infinite-loop', 'compile-error', 'network-blocked', 'output-flood']) assert.ok(names.includes(name), name);
  const languages = new Set(e2bSmokeCases.map((c) => c.language));
  for (const language of ['python', 'java', 'c', 'cpp', 'rust', 'sql']) assert.ok(languages.has(language), language);
});

test('the network probe passes only when no bytes came back, never on a crash or timeout', () => {
  const network = e2bSmokeCases.find((c) => c.name === 'network-blocked');
  assert.match(network.code, /1\.1\.1\.1/);
  assert.match(network.code, /ssl/, 'it makes a TLS request, not just a connection');
  assert.match(network.code, /gethostbyname/, 'it looks up a name');
  assert.doesNotMatch(network.code, /create_connection\([^)]*\)\s*\n\s*(?:connection|c)\.close\(\)\s*\n\s*print\("EGRESS"\)/, 'an open connection alone is not egress');
  assert.equal(judgeSmokeCase(network, [clean('BLOCKED')]), true);
  assert.equal(judgeSmokeCase(network, [clean('EGRESS tls')]), false);
  assert.equal(judgeSmokeCase(network, [clean('BLOCKED', { exitCode: 1 })]), false);
  assert.equal(judgeSmokeCase(network, [clean('BLOCKED', { timedOut: true })]), false);
  assert.equal(judgeSmokeCase(network, [clean('')]), false, 'silence is not a verdict');
});

test('the network probe, run for real in python, reports BLOCKED when nothing answers and EGRESS when something does', async () => {
  const { spawnSync } = await import('node:child_process');
  const network = e2bSmokeCases.find((c) => c.name === 'network-blocked');
  const python = spawnSync('python3', ['--version']).status === 0 ? 'python3' : spawnSync('python', ['--version']).status === 0 ? 'python' : null;
  if (!python) return;
  // A fake socket layer: a connection opens but no data ever comes back, which is what E2B's firewall does.
  const silent = spawnSync(python, ['-c', `import socket, ssl
class S:
    def __init__(s,*a,**k): pass
    def settimeout(s,t): pass
    def connect(s,a): pass
    def send(s,d): return len(d)
    sendall=send
    def recv(s,n): return b''
    def sendto(s,d,a): return len(d)
    def recvfrom(s,n): raise OSError('timeout')
    def close(s): pass
    def __enter__(s): return s
    def __exit__(s,*a): pass
socket.socket=S
socket.create_connection=lambda *a,**k: S()
def blocked(*a,**k): raise OSError('no route')
socket.gethostbyname=blocked
socket.getaddrinfo=blocked
class Ctx:
    def wrap_socket(s,sock,**k): raise ssl.SSLEOFError('eof')
ssl.create_default_context=lambda *a,**k: Ctx()
exec(compile(${JSON.stringify(network.code)}, 'probe', 'exec'))`], { encoding: 'utf8', timeout: 20000 });
  assert.equal(silent.stdout.trim(), 'BLOCKED', silent.stderr);
  const open = spawnSync(python, ['-c', `import socket
class S:
    def __init__(s,*a,**k): pass
    def settimeout(s,t): pass
    def send(s,d): return len(d)
    sendall=send
    def recv(s,n): return b'HTTP/1.1 301'
    def close(s): pass
socket.create_connection=lambda *a,**k: S()
socket.gethostbyname=lambda h: '93.184.216.34'
exec(compile(${JSON.stringify(network.code)}, 'probe', 'exec'))`], { encoding: 'utf8', timeout: 20000 });
  assert.match(open.stdout.trim(), /^EGRESS/, open.stderr);
});

test('the network probe finishes inside the 5 s per-test limit even when every request hangs', async () => {
  const { spawnSync } = await import('node:child_process');
  const network = e2bSmokeCases.find((c) => c.name === 'network-blocked');
  const python = spawnSync('python3', ['--version']).status === 0 ? 'python3' : spawnSync('python', ['--version']).status === 0 ? 'python' : null;
  if (!python) return;
  const started = Date.now();
  const hung = spawnSync(python, ['-c', `import socket, ssl, time
class S:
    def __init__(s,*a,**k): pass
    def settimeout(s,t): pass
    def send(s,d): return len(d)
    sendall=send
    def recv(s,n): time.sleep(30); return b''
    def sendto(s,d,a): return len(d)
    def close(s): pass
socket.socket=S
socket.create_connection=lambda *a,**k: time.sleep(30)
socket.gethostbyname=lambda h: time.sleep(30)
exec(compile(${JSON.stringify(network.code)}, 'probe', 'exec'))`], { encoding: 'utf8', timeout: 20000 });
  assert.equal(hung.stdout.trim(), 'BLOCKED', hung.stderr);
  assert.ok(Date.now() - started < 4500, `the probe took ${Date.now() - started} ms; the limit is 5000 ms with no room for sandbox start-up`);
});

test('the blocked result only counts when the positive control received data', async () => {
  const argv = ['--allow', '--network-control'];
  const env = { E2B_API_KEY: 'k' };
  const run = async ({ language }) => language === 'python' ? [clean('BLOCKED')] : [clean('42')];
  const networkOf = (report) => report.checks.find((c) => c.name === 'network-blocked');

  const good = await runE2bSmoke({ argv, env, run, runControl: async () => ({ output: 'EGRESS tls', ms: 5 }) });
  assert.equal(networkOf(good).passed, true);
  assert.equal(good.control.passed, true);

  const deaf = await runE2bSmoke({ argv, env, run, runControl: async () => ({ output: 'BLOCKED', ms: 5 }) });
  assert.equal(deaf.control.passed, false);
  assert.equal(networkOf(deaf).passed, false, 'a blocked result without a working control proves nothing');

  const broken = await runE2bSmoke({ argv, env, run, runControl: async () => { throw new Error('create failed'); } });
  assert.equal(networkOf(broken).passed, false);

  let controlCalls = 0;
  const off = await runE2bSmoke({ argv: ['--allow'], env, run, runControl: async () => { controlCalls += 1; return { output: 'EGRESS', ms: 1 }; } });
  assert.equal(controlCalls, 0, 'the control is off unless asked for');
  assert.equal(off.control, null);
  assert.equal(networkOf(off).passed, true, 'without the flag the check is judged on its own, and the output says it is unconfirmed');
});

test('the control sandbox is created only by the smoke script, never by the runner', () => {
  const smoke = readFileSync('scripts/e2b-smoke.mjs', 'utf8');
  assert.match(smoke, /allowInternetAccess:\s*true/);
  assert.match(smoke, /--network-control/);
  assert.doesNotMatch(smoke, /runnerFromEnv\([^)]*\)[^;]*allowInternetAccess/);
});

test('the timeout probe needs a real time-out and the compile probe a real compile error', () => {
  const loop = e2bSmokeCases.find((c) => c.name === 'infinite-loop');
  assert.equal(judgeSmokeCase(loop, [clean('', { timedOut: true, exitCode: 137 })]), true);
  assert.equal(judgeSmokeCase(loop, [clean('', { exitCode: 1 })]), false);
  const compile = e2bSmokeCases.find((c) => c.name === 'compile-error');
  assert.equal(judgeSmokeCase(compile, [clean('', { compileError: true, exitCode: null })]), true);
  assert.equal(judgeSmokeCase(compile, [clean('')]), false);
  const wrong = e2bSmokeCases.find((c) => c.name === 'wrong-answer');
  assert.equal(judgeSmokeCase(wrong, [clean('41')]), true, 'a clean run with the wrong output is the expected wrong answer');
  assert.equal(judgeSmokeCase(wrong, [clean('42')]), false);
});

test('cost is estimated from sandbox seconds and the stated rates', () => {
  const cost = estimateCostUsd({ sandboxSeconds: 10, vcpus: 2, memoryGiB: 1, vcpuUsdPerSecond: 0.00001, gibUsdPerSecond: 0.000005 });
  assert.equal(cost.toFixed(6), '0.000250');
});

test('the smoke is never run by CI or by the unit suite', () => {
  for (const file of readdirSync('.github/workflows')) {
    assert.doesNotMatch(readFileSync(`.github/workflows/${file}`, 'utf8'), /e2b-smoke/, file);
  }
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
  assert.ok(!Object.values(scripts).some((command) => /e2b-smoke\.mjs/.test(command)), 'no npm script runs it');
});
