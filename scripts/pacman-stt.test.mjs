/**
 * Speech to text, as an ordinary route.
 *
 * No WebSocket relay. An app-router route handler cannot upgrade a connection,
 * and standing up a second process for the pilot would be a deployment to
 * maintain for a feature behind a flag. So the browser detects the end of an
 * utterance locally, uploads the chunk, and gets text back. Barge-in is decided
 * in the browser too, by the turn-taking machine, which is where it has to be:
 * a round trip to decide whether someone is talking is a round trip too slow.
 *
 * The cost of this choice is latency, which is measured rather than assumed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { MAX_AUDIO_BYTES, MAX_UTTERANCE_SECONDS, audioRefusal } from '../lib/pacman/sttLimits.ts';

test('an empty upload is refused before anything is sent to a provider', () => {
  const refusal = audioRefusal({ bytes: 0, contentType: 'audio/webm' });
  assert.ok(refusal);
  assert.equal(refusal.status, 400);
});

test('an upload past the size cap is refused', () => {
  const refusal = audioRefusal({ bytes: MAX_AUDIO_BYTES + 1, contentType: 'audio/webm' });
  assert.ok(refusal);
  assert.equal(refusal.status, 413);
});

test('a size at the cap is allowed', () => {
  assert.equal(audioRefusal({ bytes: MAX_AUDIO_BYTES, contentType: 'audio/webm' }), null);
});

test('a content type that is not audio is refused', () => {
  for (const contentType of ['application/zip', 'text/html', 'image/png', '']) {
    const refusal = audioRefusal({ bytes: 1024, contentType });
    assert.ok(refusal, `${contentType} was accepted`);
    assert.equal(refusal.status, 415);
  }
});

test('the audio types a browser actually records are allowed', () => {
  for (const contentType of ['audio/webm', 'audio/webm;codecs=opus', 'audio/ogg', 'audio/mp4', 'audio/wav']) {
    assert.equal(audioRefusal({ bytes: 2048, contentType }), null, `${contentType} was refused`);
  }
});

test('the size cap follows from the utterance cap, not from a round number', () => {
  // 16 kHz, 16-bit mono is 32 kB a second; the cap is that with headroom for a
  // container, so a legitimate long answer is never refused.
  assert.ok(MAX_AUDIO_BYTES >= MAX_UTTERANCE_SECONDS * 32_000, `${MAX_AUDIO_BYTES} is below the utterance cap`);
  assert.ok(MAX_AUDIO_BYTES <= MAX_UTTERANCE_SECONDS * 32_000 * 2, 'the cap is loose enough to be no cap');
});

test('the route is flagged, authenticated, consented and scoped', () => {
  const source = readFileSync(new URL('../app/api/pacman/stt/route.ts', import.meta.url), 'utf8');
  assert.ok(/pacmanEnabled\(process\.env\)/.test(source), 'not behind the flag');
  assert.ok(/requireAuth\(\['student'\]\)/.test(source), 'not role-scoped');
  assert.ok(/consentSatisfied/.test(source), 'audio is accepted without consent');
  assert.ok(/voice:\s*true/.test(source), 'voice consent is not required for audio');
});

test('the route checks the size before it reads the whole body', () => {
  const source = readFileSync(new URL('../app/api/pacman/stt/route.ts', import.meta.url), 'utf8');
  const header = source.indexOf("content-length");
  const read = source.indexOf('arrayBuffer');
  assert.ok(header >= 0 && header < read, 'the body is buffered before its size is checked');
});

test('the route stores no audio', () => {
  const source = readFileSync(new URL('../app/api/pacman/stt/route.ts', import.meta.url), 'utf8');
  // Consent says audio is not stored. A route that wrote it would make that a
  // lie, and the consent screen is the one promise a candidate reads.
  assert.ok(!/updateOne|insertOne|save\(|writeFile/.test(source), 'the route writes the audio somewhere');
});

test('nothing in the route or the limits logs', () => {
  for (const file of ['../app/api/pacman/stt/route.ts', '../lib/pacman/sttLimits.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(!/console\.(log|info|warn|error|debug)/.test(source), `${file} logs`);
  }
});

test('the transcript is returned as text and not acted on', () => {
  const source = readFileSync(new URL('../app/api/pacman/stt/route.ts', import.meta.url), 'utf8');
  // The text goes back to the browser, which puts it in the box for the
  // candidate to see and send. It must not be fed straight into a turn: a
  // mis-heard sentence would then be submitted without anyone reading it.
  assert.ok(!/takeTurn|applyCandidateTurn/.test(source), 'a transcript is submitted as a turn without review');
});

test('the browser decides barge-in, not this route', () => {
  const client = readFileSync(new URL('../lib/pacman/voiceClient.ts', import.meta.url), 'utf8');
  assert.ok(/turnTaking|apply\(/.test(client), 'the client does not run the turn-taking machine');
  const source = readFileSync(new URL('../app/api/pacman/stt/route.ts', import.meta.url), 'utf8');
  assert.ok(!/bargeIn|barge_in/.test(source), 'the server is deciding barge-in');
});
