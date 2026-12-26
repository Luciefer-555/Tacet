import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { outputsMatch } from '../lib/runner/policy.ts';
import { PORT_EXTENSIONS, portHash, readPort, verifyPorts } from './problem-library/verify-ports.mjs';

const PILOT = 'problems/pilot';
const pilots = readdirSync(PILOT).filter((name) => name.endsWith('.json'))
  .map((name) => ({ slug: name.slice(0, -5), problem: JSON.parse(readFileSync(`${PILOT}/${name}`, 'utf8')) }));
const ported = pilots.flatMap(({ slug, problem }) => Object.keys(PORT_EXTENSIONS)
  .filter((language) => problem.starterCode?.[language] !== undefined)
  .map((language) => ({ slug, problem, language })));

test('at least eight pilot problems are offered in each of the four new languages', () => {
  for (const language of Object.keys(PORT_EXTENSIONS)) {
    const offered = ported.filter((entry) => entry.language === language);
    assert.ok(offered.length >= 8, `${language}: ${offered.length}`);
  }
});

/** A language is offered only if its reference was run, on these very cases, and matched. */
test('every offered port has a recorded run of exactly this reference, starter and these cases', () => {
  assert.ok(ported.length > 0);
  for (const { slug, problem, language } of ported) {
    const { reference, starter, verified } = readPort(slug, language);
    assert.equal(verified, portHash(reference, starter, problem.testCases), `${slug} ${language}: run scripts/problem-library/verify-ports.mjs again`);
    assert.equal(problem.starterCode[language], starter, `${slug} ${language}: run scripts/problem-library/build.py`);
  }
});

test('the hash changes with the reference, the starter or any case', () => {
  const cases = [{ input: 'a', expectedOutput: 'b' }];
  const hash = portHash('r', 's', cases);
  assert.equal(portHash('r', 's', cases), hash);
  for (const other of [portHash('r2', 's', cases), portHash('r', 's2', cases), portHash('r', 's', [{ input: 'a', expectedOutput: 'c' }])]) {
    assert.notEqual(other, hash);
  }
  assert.equal(portHash('r\r\n', 's', cases), portHash('r\n', 's', cases), 'a Windows checkout is the same source');
});

test('the JavaScript references, run here with node, print every stored output', () => {
  const offered = ported.filter((entry) => entry.language === 'javascript');
  for (const { slug, problem } of offered) {
    const { reference, starter } = readPort(slug, 'javascript');
    for (const [index, testCase] of problem.testCases.entries()) {
      const done = spawnSync(process.execPath, ['-e', reference], { input: testCase.input, encoding: 'utf8', timeout: 10_000 });
      assert.equal(done.status, 0, `${slug} case ${index}: ${done.stderr}`);
      assert.ok(outputsMatch(done.stdout, testCase.expectedOutput), `${slug} case ${index}`);
    }
    const started = spawnSync(process.execPath, ['-e', starter], { input: problem.testCases[0].input, encoding: 'utf8', timeout: 10_000 });
    assert.notEqual(started.status, 0, `${slug}: the starter must fail`);
  }
});

test('a port is recorded only when every case matched and the starter failed', async () => {
  const clean = (stdout) => ({ stdout, stderr: '', exitCode: 0, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false });
  const problem = { testCases: [{ input: '1', expectedOutput: 'one' }, { input: '2', expectedOutput: 'two' }] };
  const port = { reference: 'good', starter: 'blank' };
  const answer = (good) => async ({ programs }) => programs.map(({ code, stdin }) => code === 'blank' ? { ...clean(''), exitCode: 1 } : clean(good[stdin]));
  const entries = [{ slug: 'p', problem, ...port }];

  const passing = await verifyPorts({ language: 'go', entries, run: answer({ 1: 'one', 2: 'two' }) });
  assert.deepEqual(passing, [{ slug: 'p', passed: 2, cases: 2, starterFails: true, hash: portHash('good', 'blank', problem.testCases) }]);

  const wrong = await verifyPorts({ language: 'go', entries, run: answer({ 1: 'one', 2: 'TWO' }) });
  assert.equal(wrong[0].hash, null);

  const solvedStarter = await verifyPorts({ language: 'go', entries, run: async ({ programs }) => programs.map(({ stdin }) => clean(stdin === '1' ? 'one' : 'two')) });
  assert.equal(solvedStarter[0].hash, null);
});

test('every port folder file has its partner', () => {
  for (const entry of readdirSync('problems/library-src')) {
    for (const extension of Object.values(PORT_EXTENSIONS)) {
      assert.equal(existsSync(`problems/library-src/${entry}/reference.${extension}`), existsSync(`problems/library-src/${entry}/starter.${extension}`), `${entry} .${extension}`);
    }
  }
});

test('a ported problem does not tell a student to use Python', () => {
  for (const { slug, problem } of ported) {
    assert.doesNotMatch(problem.statement, /Python standard library|`per_ticket` in the starter/, slug);
  }
});
