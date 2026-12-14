/**
 * The browser side of a voice round.
 *
 * Everything here is glue: it turns a microphone and an audio element into the
 * events `turnTaking.ts` understands, and turns that machine's decisions back
 * into playback and uploads. All judgement lives in the machine, which is pure
 * and tested; this file is the part that cannot be tested without a browser, so
 * it is kept as thin as it can be.
 *
 * Barge-in is decided here rather than on the server. A round trip to ask
 * whether somebody is talking takes longer than the interruption it is trying
 * to notice.
 */

import { apply, createCall, DEFAULT_TIMING, type CallEvent, type CallState } from '@/lib/pacman/turnTaking';

export interface VoiceClientHooks {
  /** Called whenever the machine's state changes, for the UI to render. */
  readonly onState: (state: CallState) => void;
  /** Called with a finished utterance's audio, to upload for transcription. */
  readonly onUtterance: (audio: Blob) => void;
}

export interface VoiceClient {
  readonly state: () => CallState;
  readonly send: (event: CallEvent) => void;
  readonly stop: () => void;
}

/**
 * A client over an existing state machine. The clock is injected so a caller
 * can drive it from a test or from a recording, exactly as the machine is.
 */
export function createVoiceClient(hooks: VoiceClientHooks, { now = () => Date.now() } = {}): VoiceClient {
  let state = createCall({ now: now(), timing: DEFAULT_TIMING });
  let stopped = false;

  function send(event: CallEvent) {
    if (stopped) return;
    const next = apply(state, event, { now: now() });
    if (next !== state) {
      state = next;
      hooks.onState(state);
    }
  }

  return {
    state: () => state,
    send,
    stop: () => {
      stopped = true;
      state = apply(state, { type: 'hangup' }, { now: now() });
      hooks.onState(state);
    },
  };
}

/**
 * How loud a frame is, as a single number between 0 and 1. Root mean square
 * rather than a peak: one click should not read as speech.
 */
export function frameEnergy(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let total = 0;
  for (let index = 0; index < samples.length; index += 1) total += samples[index] * samples[index];
  return Math.sqrt(total / samples.length);
}

/**
 * The room's own noise, measured over the frames captured before anyone speaks.
 * A hostel room at 11pm and a shared lab at noon are not the same room, and one
 * fixed threshold cannot serve both.
 */
export function calibrateNoiseFloor(frames: readonly Float32Array[]): number {
  if (frames.length === 0) return DEFAULT_TIMING.defaultNoiseFloor;
  const energies = frames.map(frameEnergy).sort((a, b) => a - b);
  // The median, so one cough during calibration does not set the floor.
  return energies[Math.floor(energies.length / 2)];
}
