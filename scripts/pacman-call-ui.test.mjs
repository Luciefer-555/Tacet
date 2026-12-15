/**
 * The call UI, in the parts that can be tested without a browser.
 *
 * Two things are tested here rather than in Playwright, because Playwright
 * cannot prove either one.
 *
 * The microphone gate. A test that clicks through the consent screen and then
 * checks the microphone was not opened only proves that *this* path does not
 * open it. What has to be true is stronger: there is exactly one place in the
 * whole app that can open a microphone, and it cannot be called without being
 * handed a consent record. That is a property of the source, so it is asserted
 * against the source.
 *
 * The view model. What each ghost looks like at a given moment, what the timer
 * reads, which caption is showing - all of it is derived from the call state by
 * a pure function, so the interesting cases (a ghost cut off mid-sentence, a
 * reconnect, a muted microphone during a ghost's turn) are unit tests instead
 * of a browser trying to reproduce a race.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { openMicrophone, MicConsentError } from '../lib/pacman/mic.ts';
import { callView, formatElapsed, GHOST_UI_STATES } from '../lib/pacman/callUi.ts';
import { createCall, apply } from '../lib/pacman/turnTaking.ts';

// ------------------------------------------------------- the microphone gate

function sourceFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry)) found.push(full);
  }
  return found;
}

test('exactly one module in the app can open a microphone', () => {
  const root = new URL('..', import.meta.url).pathname.replace(/^\//, '');
  const holders = [];
  for (const dir of ['app', 'lib', 'components'].map((d) => join(root, d))) {
    let files;
    try { files = sourceFiles(dir); } catch { continue; }
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      // Normalised to a repo-relative path: the walk yields a Windows drive
      // path, and the assertion below has to read the same on either platform.
      if (/getUserMedia/.test(source)) {
        holders.push(file.replace(/\\/g, '/').replace(/^.*?\/(app|lib|components)\//, '$1/'));
      }
    }
  }
  assert.deepEqual(holders, ['lib/pacman/mic.ts'], `getUserMedia appears in: ${holders.join(', ')}`);
});

test('the microphone cannot be opened without a consent record', async () => {
  // Consent is an argument, not an assumption. A caller that has not got one
  // cannot even express the call.
  await assert.rejects(() => openMicrophone({ voice: false, consentVersion: 1 }), MicConsentError);
  await assert.rejects(() => openMicrophone({ voice: true, consentVersion: 0 }), MicConsentError);
  await assert.rejects(() => openMicrophone(null), MicConsentError);
});

test('a refused consent is refused before any browser API is touched', async () => {
  // No navigator in this process at all: if the gate reached for one, this
  // would throw a TypeError rather than MicConsentError.
  await assert.rejects(
    () => openMicrophone({ voice: false, consentVersion: 1 }),
    (error) => error instanceof MicConsentError,
  );
});

test('the gate names no provider and logs nothing', () => {
  const source = readFileSync(new URL('../lib/pacman/mic.ts', import.meta.url), 'utf8');
  assert.ok(!/console\./.test(source));
  assert.ok(!/api[-_]?key/i.test(source));
});

// ------------------------------------------------------------- the timer

test('the timer reads as minutes and seconds from the first second', () => {
  assert.equal(formatElapsed(0), '0:00');
  assert.equal(formatElapsed(1_000), '0:01');
  assert.equal(formatElapsed(61_000), '1:01');
  assert.equal(formatElapsed(600_000), '10:00');
});

test('a negative or missing elapsed time reads as zero, not as NaN', () => {
  assert.equal(formatElapsed(-5), '0:00');
  assert.equal(formatElapsed(Number.NaN), '0:00');
});

// --------------------------------------------------------- the ghost states

test('every state a ghost tile can be in is declared', () => {
  assert.deepEqual([...GHOST_UI_STATES], ['idle', 'thinking', 'speaking', 'conceded']);
});

test('a ghost that is speaking is the only one not idle', () => {
  const state = apply(createCall({ now: 0 }), { type: 'ghost_started', ghostId: 'tech' }, { now: 10 });
  const view = callView(state, { now: 20, startedAt: 0, pending: null, conceded: [] });
  assert.equal(view.ghosts.find((g) => g.id === 'tech').state, 'speaking');
  for (const other of view.ghosts.filter((g) => g.id !== 'tech')) {
    assert.equal(other.state, 'idle', `${other.id} was ${other.state}`);
  }
});

test('the ghost waiting on a model call is thinking, not idle', () => {
  const view = callView(createCall({ now: 0 }), { now: 20, startedAt: 0, pending: 'business', conceded: [] });
  assert.equal(view.ghosts.find((g) => g.id === 'business').state, 'thinking');
});

test('a ghost that has conceded stays visible, marked conceded', () => {
  const view = callView(createCall({ now: 0 }), { now: 20, startedAt: 0, pending: null, conceded: ['logic'] });
  const logic = view.ghosts.find((g) => g.id === 'logic');
  assert.equal(logic.state, 'conceded');
  assert.equal(view.ghosts.length, 4, 'a ghost disappeared from the call');
});

test('speaking wins over thinking for the same ghost', () => {
  const state = apply(createCall({ now: 0 }), { type: 'ghost_started', ghostId: 'tech' }, { now: 10 });
  const view = callView(state, { now: 20, startedAt: 0, pending: 'tech', conceded: [] });
  assert.equal(view.ghosts.find((g) => g.id === 'tech').state, 'speaking');
});

test('a ghost tile never carries its hidden brief', () => {
  const view = callView(createCall({ now: 0 }), { now: 0, startedAt: 0, pending: null, conceded: [] });
  const serialised = JSON.stringify(view);
  assert.ok(!/brief|concessionRule|satisfiedBy/.test(serialised), serialised.slice(0, 200));
});

// ------------------------------------------------------------ the call line

test('the call line says who holds the floor', () => {
  const idle = callView(createCall({ now: 0 }), { now: 0, startedAt: 0, pending: null, conceded: [] });
  assert.match(idle.status, /your turn|listening/i);

  const speaking = apply(createCall({ now: 0 }), { type: 'ghost_started', ghostId: 'tech' }, { now: 10 });
  assert.match(callView(speaking, { now: 20, startedAt: 0, pending: null, conceded: [] }).status, /speaking/i);
});

test('the headphones tip shows only while the room has not been measured', () => {
  const fresh = callView(createCall({ now: 0 }), { now: 0, startedAt: 0, pending: null, conceded: [] });
  assert.equal(fresh.showHeadphonesTip, true);

  const measured = apply(createCall({ now: 0 }), { type: 'calibrated', noiseFloor: 0.04 }, { now: 10 });
  assert.equal(callView(measured, { now: 20, startedAt: 0, pending: null, conceded: [] }).showHeadphonesTip, false);
});

test('tap-to-interrupt is offered only while a ghost is speaking', () => {
  const idle = callView(createCall({ now: 0 }), { now: 0, startedAt: 0, pending: null, conceded: [] });
  assert.equal(idle.canInterrupt, false);

  const speaking = apply(createCall({ now: 0 }), { type: 'ghost_started', ghostId: 'tech' }, { now: 10 });
  assert.equal(callView(speaking, { now: 20, startedAt: 0, pending: null, conceded: [] }).canInterrupt, true);
});

test('the caption is the text actually heard, not the whole line', () => {
  let state = createCall({ now: 0 });
  state = apply(state, { type: 'calibrated', noiseFloor: 0.05 }, { now: 0 });
  state = apply(state, { type: 'ghost_started', ghostId: 'tech', text: 'What is the maximum load? And which part fails first?' }, { now: 10 });
  state = apply(state, { type: 'ghost_progress', spokenCharacters: 26 }, { now: 500 });
  state = apply(state, { type: 'speech_detected', energy: 0.9 }, { now: 700 });
  const view = callView(state, { now: 800, startedAt: 0, pending: null, conceded: [] });
  assert.equal(view.lastHeard, 'What is the maximum load? ');
  assert.equal(view.lastHeardTruncated, true);
});

test('the view is a pure function of what it is given', () => {
  const state = createCall({ now: 0 });
  const options = { now: 500, startedAt: 0, pending: null, conceded: [] };
  assert.deepEqual(callView(state, options), callView(state, options));
});

// ------------------------------------------------- the vendored components

test('the vendored registry components still open no microphone', () => {
  // The single-call-site test above already covers this, since it walks
  // components/ too. This one says out loud why those three files were allowed
  // in: a registry component that opens its own microphone is a second,
  // ungated path, and two of the ones on offer do exactly that.
  for (const file of ['bar-visualizer', 'shimmering-text', 'message']) {
    const source = readFileSync(new URL(`../components/ui/${file}.tsx`, import.meta.url), 'utf8');
    assert.ok(!/getUserMedia/.test(source), `${file} opens a microphone`);
  }
});

test('the vendored components keep their licence header and are accounted for', () => {
  const notices = readFileSync(new URL('../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8');
  for (const file of ['bar-visualizer', 'shimmering-text', 'message']) {
    const source = readFileSync(new URL(`../components/ui/${file}.tsx`, import.meta.url), 'utf8');
    assert.match(source.slice(0, 500), /MIT licensed/, `${file} lost its licence header`);
    assert.match(source.slice(0, 500), /THIRD_PARTY_NOTICES\.md/, `${file} does not point at the notices`);
    assert.ok(notices.includes(`components/ui/${file}.tsx`), `${file} is not listed in the notices`);
  }
  assert.match(notices, /MIT License/, 'the notices carry no licence text');
});

test('no vendored component fetches anything from a third-party host', () => {
  // The Orb was rejected for exactly this: it pulls a texture from a Google
  // CDN, which from a candidate's browser mid-assessment sends their IP and
  // the timing of their session to a host outside this deployment.
  for (const file of ['bar-visualizer', 'shimmering-text', 'message']) {
    const source = readFileSync(new URL(`../components/ui/${file}.tsx`, import.meta.url), 'utf8');
    // Only block comments and whole-line comments are stripped. Stripping from
    // any `//` would delete the URLs this is looking for, since `https://`
    // contains one - which is exactly what an earlier version of this test did,
    // and it passed the Orb as a result.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/https?:\/\//.test(code), `${file} reaches an external host`);
  }
});

test('no dependency was added for any of this', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  for (const banned of ['streamdown', '@elevenlabs/react', '@elevenlabs/client', 'livekit-client']) {
    assert.ok(!(banned in deps), `${banned} was installed`);
  }
  // The ones the vendored components rely on were already here, which is the
  // whole reason these three could be taken and the others could not.
  for (const required of ['class-variance-authority', 'motion']) {
    assert.ok(required in deps, `${required} is missing, so a vendored component will not build`);
  }
});
