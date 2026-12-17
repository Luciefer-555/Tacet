/**
 * Guards on the feature itself, not on its logic.
 *
 * A feature behind a flag is only behind the flag if every route checks it, and
 * a hidden brief is only hidden if nothing outside the server reads it. Both
 * are the kind of property that holds on the day it is written and quietly
 * stops holding when someone adds the fifth route. These are the ratchets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function walk(directory) {
  const out = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function repoPath(file) {
  return relative(ROOT, file).split(sep).join('/');
}

const PACMAN_ROUTES = walk(join(ROOT, 'app', 'api', 'pacman')).filter((file) => file.endsWith('route.ts'));

test('there is at least one Pac-Man route to guard', () => {
  assert.ok(PACMAN_ROUTES.length > 0);
});

test('every Pac-Man route checks the feature flag', () => {
  for (const file of PACMAN_ROUTES) {
    const source = readFileSync(file, 'utf8');
    assert.ok(source.includes('pacmanEnabled'), `${repoPath(file)} does not check the flag`);
  }
});

test('every Pac-Man route authenticates through the shared layer', () => {
  for (const file of PACMAN_ROUTES) {
    const source = readFileSync(file, 'utf8');
    assert.ok(source.includes('requireAuth'), `${repoPath(file)} does not call requireAuth`);
    assert.ok(!/session\.role\s*===\s*'/.test(source), `${repoPath(file)} does its own role check`);
  }
});

test('every Pac-Man route validates its body with a strict schema', () => {
  for (const file of PACMAN_ROUTES) {
    const source = readFileSync(file, 'utf8');
    if (!source.includes('export async function POST')) continue;

    // An upload of audio has no JSON body to parse. It is validated all the
    // same - by audioRefusal, which checks the declared size, the real size and
    // the content type before anything reaches a provider - so the rule is that
    // a body must be *validated*, not that it must be Zod.
    if (/arrayBuffer\(\)/.test(source)) {
      assert.ok(
        /audioRefusal\(/.test(source),
        `${repoPath(file)} reads a binary body without checking its size and type`,
      );
      assert.ok(
        /content-length/.test(source),
        `${repoPath(file)} buffers a binary body before checking its declared size`,
      );
      continue;
    }

    // A POST that takes no body needs no schema, but then it must really take
    // none: no readJson, no req.json, and no request parameter to read one
    // from. A route that quietly grew a body later fails this.
    const readsBody = /readJson|req\.json\(|request\.json\(/.test(source);
    if (!readsBody) {
      assert.ok(
        /export async function POST\(\s*\)/.test(source),
        `${repoPath(file)} takes a request but validates no body`,
      );
      continue;
    }

    assert.ok(source.includes('safeParse'), `${repoPath(file)} does not validate a body`);
    assert.ok(source.includes('.strict()'), `${repoPath(file)} does not use a strict schema`);
    assert.ok(source.includes('readJson'), `${repoPath(file)} does not use readJson`);
  }
});

test('no Pac-Man route imports a model directly', () => {
  for (const file of PACMAN_ROUTES) {
    const source = readFileSync(file, 'utf8');
    assert.ok(!/from '@\/models\//.test(source), `${repoPath(file)} imports a model`);
  }
});

test('nothing outside the server reads a hidden brief, a concession rule or the rubric', () => {
  const client = [
    ...walk(join(ROOT, 'app')).filter((file) => /\.(tsx|jsx)$/.test(file)),
    ...walk(join(ROOT, 'components')).filter((file) => /\.(tsx|jsx)$/.test(file)),
  ];
  for (const file of client) {
    const source = readFileSync(file, 'utf8');
    for (const forbidden of ['pacman/roles', 'concessionRule', 'judgeRubricForPrompt', 'pacman/prompt']) {
      assert.ok(!source.includes(forbidden), `${repoPath(file)} reads ${forbidden}`);
    }
  }
});

test('no Pac-Man file logs anything', () => {
  // A provider reply is a candidate's words coming back, and a provider request
  // carries a key in a header. Neither belongs in a log line.
  const files = [
    ...walk(join(ROOT, 'lib', 'pacman')),
    join(ROOT, 'lib', 'pacmanStore.ts'),
    join(ROOT, 'lib', 'pacmanConsentStore.ts'),
    join(ROOT, 'lib', 'pacmanEligibility.ts'),
    ...PACMAN_ROUTES,
  ];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.ok(!/console\.(log|info|warn|error|debug)/.test(source), `${repoPath(file)} logs`);
  }
});

test('the documented environment variables carry no values', () => {
  const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
  const lines = example.split(/\r?\n/).filter((line) => /^(PACMAN|ELEVENLABS|GNANI)_/.test(line));
  assert.ok(lines.length > 0, 'no Pac-Man variables are documented');
  for (const line of lines) {
    const [, value = ''] = line.split('=');
    assert.equal(value.trim(), '', `${line.split('=')[0]} has a value in .env.example`);
  }
});

test('the feature flag and the kill switch are both documented', () => {
  const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
  for (const name of ['PACMAN_ENABLED', 'PACMAN_KILL_SWITCH', 'PACMAN_NIM_PER_MINUTE']) {
    assert.ok(example.includes(name), `${name} is not in .env.example`);
  }
});

test('the model budget is charged once per model call, not once per turn', () => {
  // A turn that exhausts the three debaters also drops a twist, which is a
  // second model call. Charging the minute share once a turn would let the
  // feature take up to twice its reserved share and starve the ranking panel.
  const source = readFileSync(join(ROOT, 'lib', 'pacmanStore.ts'), 'utf8');
  const loop = source.slice(source.indexOf('for (const { ghostId, kind } of wanted)'));
  const beforeLoop = source.slice(0, source.indexOf('for (const { ghostId, kind } of wanted)'));
  assert.ok(loop.includes('allowPacmanModelCall'), 'the budget is not checked inside the call loop');
  assert.ok(!beforeLoop.includes('allowPacmanModelCall()'), 'the budget is checked once before the loop');
});

test('a turn is written only after every model call has returned', () => {
  // A provider failure half way through must leave the stored round exactly as
  // it was, not advanced with one ghost's line and the rest missing.
  const source = readFileSync(join(ROOT, 'lib', 'pacmanStore.ts'), 'utf8');
  const update = source.indexOf('PacmanSession.updateOne');
  // The model call is made through ghostReply now; the invariant is the same.
  const lastCall = Math.max(source.lastIndexOf('await askPacmanGhost'), source.lastIndexOf('await ghostReply'));
  assert.ok(lastCall >= 0 && update > lastCall, 'a write happens before the model calls finish');
});
