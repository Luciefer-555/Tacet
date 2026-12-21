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

test('a network probe passes only when the connection really failed, never on a crash or timeout', () => {
  const network = e2bSmokeCases.find((c) => c.name === 'network-blocked');
  assert.match(network.code, /create_connection/);
  assert.equal(judgeSmokeCase(network, [clean('BLOCKED')]), true);
  assert.equal(judgeSmokeCase(network, [clean('EGRESS')]), false);
  assert.equal(judgeSmokeCase(network, [clean('BLOCKED', { exitCode: 1 })]), false);
  assert.equal(judgeSmokeCase(network, [clean('BLOCKED', { timedOut: true })]), false);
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
