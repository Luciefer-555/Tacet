/**
 * The call-style turn-taking machine.
 *
 * This is the piece that decides, moment to moment, who holds the floor on a
 * voice call: when a ghost may speak, when the candidate has interrupted, when
 * a ghost's half-spoken sentence is cut off and recorded as cut off, and when
 * silence means the candidate has finished rather than paused.
 *
 * It is a pure function of events and an injected clock, with no audio, no
 * timers and no browser in it. That is the only way any of this is testable:
 * barge-in is a race, and a race you cannot replay is a race you cannot fix.
 * Everything real — the microphone, the player, the detector — lives at the
 * edge and does nothing but turn hardware into these events.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCall,
  apply,
  CALL_STATES,
  DEFAULT_TIMING,
} from '../lib/pacman/turnTaking.ts';

/** Replays a list of events from t=0, advancing the clock as told. */
function play(events, options = {}) {
  let state = createCall({ now: 0, ...options });
  for (const event of events) {
    state = apply(state, event, { now: event.at ?? 0 });
  }
  return state;
}

test('a call starts with nobody holding the floor', () => {
  const state = createCall({ now: 0 });
  assert.equal(state.phase, 'idle');
  assert.equal(state.speaker, null);
  assert.equal(state.candidateUtterance, null);
});

test('every phase the machine can be in is declared', () => {
  for (const phase of CALL_STATES) assert.equal(typeof phase, 'string');
  assert.ok(CALL_STATES.includes('idle'));
  assert.ok(CALL_STATES.includes('ghost_speaking'));
  assert.ok(CALL_STATES.includes('candidate_speaking'));
  assert.ok(CALL_STATES.includes('waiting_for_candidate'));
});

// ------------------------------------------------------------- echo guard

test('the ghost audio a microphone hears back is not a candidate turn', () => {
  // Without this every ghost would interrupt itself the moment it spoke.
  const state = play([
    { type: 'ghost_started', ghostId: 'tech', at: 0 },
    { type: 'speech_detected', energy: 0.9, at: 120 },
  ]);
  assert.equal(state.phase, 'ghost_speaking');
  assert.equal(state.bargeIns, 0);
});

test('a calibrated echo floor is what makes that judgement, not a guess', () => {
  const quiet = play([
    { type: 'calibrated', noiseFloor: 0.05, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', at: 10 },
    { type: 'speech_detected', energy: 0.3, at: 400 },
  ]);
  assert.equal(quiet.bargeIns, 1, 'clear speech over a quiet room was ignored');

  const loud = play([
    { type: 'calibrated', noiseFloor: 0.5, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', at: 10 },
    { type: 'speech_detected', energy: 0.3, at: 400 },
  ]);
  assert.equal(loud.bargeIns, 0, 'room noise was taken for an interruption');
});

test('an uncalibrated call still works, on the default floor', () => {
  const state = play([
    { type: 'ghost_started', ghostId: 'tech', at: 0 },
    { type: 'speech_detected', energy: 0.95, at: 500 },
  ]);
  assert.equal(state.bargeIns, 1);
});

// --------------------------------------------------------------- barge-in

test('speech during a ghost, after the echo window, is a barge-in', () => {
  const state = play([
    { type: 'calibrated', noiseFloor: 0.05, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', at: 10 },
    { type: 'speech_detected', energy: 0.8, at: 600 },
  ]);
  assert.equal(state.phase, 'candidate_speaking');
  assert.equal(state.speaker, 'candidate');
  assert.equal(state.bargeIns, 1);
});

test('a barge-in truncates the ghost and records where it was cut', () => {
  const state = play([
    { type: 'calibrated', noiseFloor: 0.05, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', at: 10 },
    { type: 'ghost_progress', spokenCharacters: 48, at: 500 },
    { type: 'speech_detected', energy: 0.8, at: 700 },
  ]);
  assert.equal(state.interrupted.length, 1);
  assert.equal(state.interrupted[0].ghostId, 'tech');
  assert.equal(state.interrupted[0].spokenCharacters, 48);
  assert.equal(state.interrupted[0].at, 700);
});

test('a truncated ghost line is marked truncated in the transcript, not silently shortened', () => {
  // A transcript that shows the whole line would be a record of something the
  // candidate never heard, and the Judge reads that transcript.
  const state = play([
    { type: 'calibrated', noiseFloor: 0.05, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', text: 'What is the maximum load? And which component fails first?', at: 10 },
    { type: 'ghost_progress', spokenCharacters: 26, at: 500 },
    { type: 'speech_detected', energy: 0.8, at: 700 },
  ]);
  assert.equal(state.interrupted[0].heard, 'What is the maximum load? ');
  assert.equal(state.interrupted[0].truncated, true);
});

test('a ghost that finishes is not recorded as interrupted', () => {
  const state = play([
    { type: 'ghost_started', ghostId: 'tech', at: 0 },
    { type: 'ghost_finished', at: 2000 },
  ]);
  assert.equal(state.interrupted.length, 0);
  assert.equal(state.phase, 'waiting_for_candidate');
});

test('a second barge-in on the same line is counted once', () => {
  const state = play([
    { type: 'calibrated', noiseFloor: 0.05, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', at: 10 },
    { type: 'speech_detected', energy: 0.8, at: 600 },
    { type: 'speech_detected', energy: 0.9, at: 650 },
    { type: 'speech_detected', energy: 0.9, at: 700 },
  ]);
  assert.equal(state.bargeIns, 1);
  assert.equal(state.interrupted.length, 1);
});

// ------------------------------------------------------------ endpointing

test('a pause inside a sentence does not end the turn', () => {
  const state = play([
    { type: 'ghost_finished', at: 0 },
    { type: 'speech_detected', energy: 0.8, at: 100 },
    { type: 'silence', at: 100 + DEFAULT_TIMING.endpointSilenceMs - 50 },
  ]);
  assert.equal(state.phase, 'candidate_speaking', 'the turn ended on a breath');
  assert.equal(state.candidateUtterance.ended, false);
});

test('silence past the endpoint ends the turn', () => {
  const state = play([
    { type: 'ghost_finished', at: 0 },
    { type: 'speech_detected', energy: 0.8, at: 100 },
    { type: 'silence', at: 100 + DEFAULT_TIMING.endpointSilenceMs + 10 },
  ]);
  assert.equal(state.phase, 'idle');
  assert.equal(state.candidateUtterance.ended, true);
  assert.equal(state.completedUtterances.length, 1);
});

test('speech after a pause keeps the same utterance, not two', () => {
  const state = play([
    { type: 'ghost_finished', at: 0 },
    { type: 'speech_detected', energy: 0.8, at: 100 },
    { type: 'silence', at: 400 },
    { type: 'speech_detected', energy: 0.8, at: 500 },
    { type: 'silence', at: 500 + DEFAULT_TIMING.endpointSilenceMs + 10 },
  ]);
  assert.equal(state.completedUtterances.length, 1, 'a breath split the answer in two');
  assert.equal(state.completedUtterances[0].startedAt, 100);
});

test('an utterance is cut off at the maximum length rather than running for ever', () => {
  const state = play([
    { type: 'ghost_finished', at: 0 },
    { type: 'speech_detected', energy: 0.8, at: 100 },
    { type: 'speech_detected', energy: 0.8, at: 100 + DEFAULT_TIMING.maxUtteranceMs + 10 },
  ]);
  assert.equal(state.phase, 'idle');
  assert.equal(state.completedUtterances[0].endedBecause, 'max_length');
});

test('silence with nobody speaking changes nothing', () => {
  const state = play([
    { type: 'silence', at: 100 },
    { type: 'silence', at: 9_000 },
  ]);
  assert.equal(state.phase, 'idle');
  assert.equal(state.completedUtterances.length, 0);
});

// ------------------------------------------------------------ full duplex

test('a ghost may not start while the candidate is speaking', () => {
  const state = play([
    { type: 'ghost_finished', at: 0 },
    { type: 'speech_detected', energy: 0.8, at: 100 },
    { type: 'ghost_started', ghostId: 'logic', at: 200 },
  ]);
  assert.equal(state.phase, 'candidate_speaking');
  assert.equal(state.speaker, 'candidate');
  assert.equal(state.refused.length, 1);
  assert.equal(state.refused[0].reason, 'candidate_holds_the_floor');
});

test('two ghosts never speak at once', () => {
  const state = play([
    { type: 'ghost_started', ghostId: 'tech', at: 0 },
    { type: 'ghost_started', ghostId: 'business', at: 100 },
  ]);
  assert.equal(state.speaker, 'tech');
  assert.equal(state.refused[0].reason, 'ghost_already_speaking');
});

// ------------------------------------------------------------- purity

test('the same events replay to the same state', () => {
  const events = [
    { type: 'calibrated', noiseFloor: 0.05, at: 0 },
    { type: 'ghost_started', ghostId: 'tech', text: 'Put a number on it.', at: 10 },
    { type: 'speech_detected', energy: 0.8, at: 600 },
    { type: 'silence', at: 600 + DEFAULT_TIMING.endpointSilenceMs + 10 },
  ];
  assert.deepEqual(play(events), play(events));
});

test('applying an event does not mutate the state it was given', () => {
  const before = createCall({ now: 0 });
  const frozen = JSON.stringify(before);
  apply(before, { type: 'ghost_started', ghostId: 'tech' }, { now: 10 });
  assert.equal(JSON.stringify(before), frozen, 'apply mutated its input');
});

test('an unknown event is ignored rather than throwing mid-call', () => {
  const state = apply(createCall({ now: 0 }), { type: 'something_new' }, { now: 10 });
  assert.equal(state.phase, 'idle');
});

test('the machine reads no clock of its own', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../lib/pacman/turnTaking.ts', import.meta.url), 'utf8');
  assert.ok(!/Date\.now\(\)|new Date\(\)/.test(source), 'the machine reads the wall clock');
  assert.ok(!/setTimeout|setInterval/.test(source), 'the machine owns a timer');
});
