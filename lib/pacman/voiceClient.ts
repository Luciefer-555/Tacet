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

/** The rate Gnani converts everything to, so nothing higher is worth uploading. */
const UPLOAD_SAMPLE_RATE = 16_000;

/**
 * Samples as a 16-bit mono PCM WAV file. Chrome and Edge record WebM, which
 * Gnani's REST API answers with HTTP 400; WAV is on its documented list.
 */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number): Uint8Array<ArrayBuffer> {
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * 2;
  const wav = new Uint8Array(44 + dataBytes);
  const view = new DataView(wav.buffer);
  const tag = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) wav[offset + index] = text.charCodeAt(index);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let frame = 0; frame < frames; frame += 1) {
    let total = 0;
    for (const channel of channels) total += channel[frame];
    const sample = Math.max(-1, Math.min(1, total / channels.length));
    view.setInt16(44 + frame * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return wav;
}

/**
 * A browser recording, whatever its container, re-written as a WAV. The browser
 * that recorded it can decode it, and decoding in a 16 kHz context resamples it,
 * so this needs no library. Throws if the audio cannot be decoded.
 */
export async function toWav(recording: Blob): Promise<Blob> {
  const context = new OfflineAudioContext(1, 1, UPLOAD_SAMPLE_RATE);
  const decoded = await context.decodeAudioData(await recording.arrayBuffer());
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  return new Blob([encodeWav(channels, decoded.sampleRate)], { type: 'audio/wav' });
}
