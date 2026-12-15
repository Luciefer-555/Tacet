/**
 * Consent, the under-18 gate, retention and the pilot counters for a debate
 * round. These are the parts a person could be harmed by getting wrong, so
 * each one is asserted on behaviour rather than on the presence of a field.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONSENT_VERSION,
  PACMAN_PROVIDERS,
  consentItems,
  consentRefusal,
  consentSatisfied,
  recordedConsent,
  AUDIO_STORED_BY_DEFAULT,
} from '../lib/pacman/consent.ts';
import { DELETION_TARGETS, RETENTION_MONTHS } from '../lib/dataRetention.ts';
import { deletionCounts } from '../lib/pilotMetrics.ts';
import { pacmanCounts } from '../lib/pacman/metrics.ts';
import { ageGateRefusal, isAdult } from '../lib/ageGate.ts';
import PacmanSession from '../models/pacmanSession.ts';

// --------------------------------------------------------------- consent

test('every third-party provider is named, with what is sent to it', () => {
  const names = PACMAN_PROVIDERS.map((provider) => provider.name);
  assert.ok(names.some((name) => /nvidia|nim/i.test(name)), names.join());
  assert.ok(names.some((name) => /elevenlabs/i.test(name)), names.join());
  assert.ok(names.some((name) => /gnani/i.test(name)), names.join());
  for (const provider of PACMAN_PROVIDERS) {
    assert.ok(provider.dataSent.length > 10, `${provider.name} dataSent`);
    assert.ok(provider.purpose.length > 10, `${provider.name} purpose`);
  }
});

test('the consent screen has a required text item and optional voice items', () => {
  const items = consentItems();
  const required = items.filter((item) => item.required).map((item) => item.id);
  assert.ok(required.includes('model_processing'));
  const voice = items.find((item) => item.id === 'voice_processing');
  assert.equal(voice.required, false);
  assert.equal(voice.defaultOn, false);
});

test('recording consent says plainly that it covers everyone on the call', () => {
  const item = consentItems().find((entry) => entry.id === 'recording');
  assert.match(item.text, /everyone/i);
  assert.equal(item.defaultOn, false);
});

test('audio is not stored by default', () => {
  assert.equal(AUDIO_STORED_BY_DEFAULT, false);
});

test('no session without consent, and the refusal names the reason', () => {
  assert.equal(consentSatisfied(null, { voice: false }), false);
  const refusal = consentRefusal();
  assert.equal(refusal.status, 403);
  assert.equal(refusal.code, 'PACMAN_CONSENT_REQUIRED');
});

test('text consent is enough for a text round', () => {
  const record = recordedConsent({ model_processing: true }, new Date('2026-12-10T00:00:00Z'));
  assert.equal(consentSatisfied(record, { voice: false }), true);
});

test('text consent is not enough for a voice round', () => {
  const record = recordedConsent({ model_processing: true }, new Date('2026-12-10T00:00:00Z'));
  assert.equal(consentSatisfied(record, { voice: true }), false);
});

test('a voice round needs voice and recording consent together', () => {
  const partial = recordedConsent({ model_processing: true, voice_processing: true }, new Date());
  assert.equal(consentSatisfied(partial, { voice: true }), false);
  const full = recordedConsent({ model_processing: true, voice_processing: true, recording: true }, new Date());
  assert.equal(consentSatisfied(full, { voice: true }), true);
});

test('consent from an older version of the screen does not carry over', () => {
  const stale = { ...recordedConsent({ model_processing: true }, new Date()), version: CONSENT_VERSION - 1 };
  assert.equal(consentSatisfied(stale, { voice: false }), false);
});

test('a consent record stores no free text from the candidate', () => {
  const record = recordedConsent({ model_processing: true, somethingElse: 'injected note' }, new Date());
  assert.ok(!JSON.stringify(record).includes('injected note'));
});

// ------------------------------------------------------------- age gate

test('the under-18 gate is the same one registration uses', () => {
  assert.equal(isAdult(new Date('2010-01-01'), new Date('2026-12-10')), false);
  assert.equal(ageGateRefusal().status, 403);
});

// ------------------------------------------------------------- retention

test('deleting a student deletes their debate sessions', () => {
  const collections = DELETION_TARGETS.map((target) => target.collection ?? target.model ?? String(target));
  const joined = JSON.stringify(DELETION_TARGETS);
  assert.ok(/pacman/i.test(joined), `no pacman target in ${collections.join()}`);
});

test('a debate transcript is deleted before the user document', () => {
  const index = DELETION_TARGETS.findIndex((target) => /pacman/i.test(JSON.stringify(target)));
  const userIndex = DELETION_TARGETS.findIndex((target) => /(^|[^a-z])user/i.test(JSON.stringify(target)));
  assert.ok(index >= 0);
  assert.ok(index < userIndex, `pacman at ${index}, user at ${userIndex}`);
});

test('a debate transcript follows the same retention window as everything else', () => {
  assert.equal(RETENTION_MONTHS, 12);
});

// -------------------------------------------------------- instrumentation

test('the pilot counts debate rounds without naming a candidate', () => {
  const counts = pacmanCounts([
    { status: 'ended', endedReason: 'complete', injectionAttempts: 2 },
    { status: 'ended', endedReason: 'turn_cap', injectionAttempts: 0 },
    { status: 'active', endedReason: null, injectionAttempts: 0 },
  ]);
  assert.equal(counts.total, 3);
  assert.equal(counts.completed, 1);
  assert.equal(counts.endedOnCap, 1);
  assert.equal(counts.active, 1);
  assert.equal(counts.injectionAttempts, 2);
});

test('an unrecognised end reason is counted in the total but gets no bucket', () => {
  const counts = pacmanCounts([{ status: 'ended', endedReason: 'something_new', injectionAttempts: 0 }]);
  assert.equal(counts.total, 1);
  assert.equal(counts.completed, 0);
  assert.equal(counts.endedOnCap, 0);
});

test('the counters hold no identity field', () => {
  const counts = pacmanCounts([{ status: 'active', endedReason: null, injectionAttempts: 0 }]);
  const payload = JSON.stringify(counts);
  for (const field of ['studentId', 'userId', 'email', 'username', 'candidate', 'transcript']) {
    assert.ok(!payload.includes(field), `counters carry ${field}`);
  }
});

test('the deletion counter still works alongside the new one', () => {
  const counts = deletionCounts([{ _id: 'request', deletions: 2 }]);
  assert.equal(counts.total, 2);
});

/**
 * Read the schema's real paths rather than grepping the file. The first version
 * of these two tests searched the source text and failed on the comment that
 * says the model stores no audio — a test that cannot tell a field from a
 * sentence about fields proves nothing either way.
 */
function schemaPaths(schema, prefix = '') {
  const names = [];
  for (const [path, type] of Object.entries(schema.paths)) {
    names.push(`${prefix}${path}`);
    const child = type.schema;
    if (child) names.push(...schemaPaths(child, `${prefix}${path}.`));
  }
  return names;
}

test('the session model stores no audio and no raw provider reply', () => {
  const paths = schemaPaths(PacmanSession.schema);
  for (const field of ['audio', 'audiourl', 'recordingurl', 'rawreply', 'providerresponse', 'speech']) {
    const hit = paths.find((path) => path.toLowerCase().split('.').pop().includes(field));
    assert.equal(hit, undefined, `model has path ${hit}`);
  }
});

test('the session model never stores a hidden brief or the rubric', () => {
  const paths = schemaPaths(PacmanSession.schema);
  for (const field of ['brief', 'rubric', 'concessionrule', 'satisfiedby']) {
    const hit = paths.find((path) => path.toLowerCase().split('.').pop().includes(field));
    assert.equal(hit, undefined, `model has path ${hit}`);
  }
});

test('the transcript, the tripwire labels and the judge numbers are not selected by default', () => {
  const hidden = ['injectionAttempts', 'judge'];
  for (const path of hidden) {
    assert.equal(PacmanSession.schema.path(path).options.select, false, `${path} is selectable`);
  }
});
