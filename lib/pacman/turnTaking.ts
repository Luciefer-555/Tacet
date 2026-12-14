/**
 * Who holds the floor on a voice call.
 *
 * This decides, moment to moment, when a ghost may speak, when the candidate
 * has interrupted, when a ghost's half-spoken sentence is cut off and recorded
 * as cut off, and when silence means "finished" rather than "drawing breath".
 *
 * It is a pure function of events and an injected clock. No audio, no timers,
 * no browser. That is not tidiness: barge-in is a race, and a race you cannot
 * replay is a race you cannot fix. Everything real — the microphone, the
 * player, the voice-activity detector — lives at the edge and does nothing but
 * turn hardware into the events below, so every timing decision can be replayed
 * in a test at whatever millisecond made it go wrong.
 *
 * Two rules here are not obvious and both come from how calls actually fail.
 *
 * The echo guard. A laptop microphone hears the laptop speaker, so without a
 * guard every ghost interrupts itself the instant it starts talking. The guard
 * is an opening window plus a calibrated noise floor, and the floor is measured
 * from the room rather than guessed — a hostel room at 11pm and a shared lab at
 * noon are not the same room, and one fixed threshold cannot serve both.
 *
 * Truncation is recorded, not hidden. When a candidate talks over a ghost, the
 * transcript keeps only what was actually heard and marks the line truncated.
 * Keeping the whole line would put words in the record that the candidate never
 * heard — and the Judge reads that record.
 */

export const CALL_STATES = Object.freeze([
  'idle',
  'ghost_speaking',
  'candidate_speaking',
  'waiting_for_candidate',
] as const);

export type CallPhase = (typeof CALL_STATES)[number];

export interface CallTiming {
  /**
   * How long after a ghost starts its own audio cannot be an interruption.
   * Covers the speaker-to-microphone path plus the detector's own window.
   */
  readonly echoWindowMs: number;
  /** Silence this long ends the candidate's turn. */
  readonly endpointSilenceMs: number;
  /** A single turn never runs longer than this. */
  readonly maxUtteranceMs: number;
  /** Used until the room has been measured. */
  readonly defaultNoiseFloor: number;
  /** How far above the floor counts as speech rather than room noise. */
  readonly speechMargin: number;
}

export const DEFAULT_TIMING: CallTiming = Object.freeze({
  echoWindowMs: 250,
  // Long enough for a comma, short enough not to feel broken. Indian English in
  // a second language pauses more than a native speaker, and cutting someone off
  // mid-thought is the rudest thing a voice interface can do.
  endpointSilenceMs: 900,
  maxUtteranceMs: 90_000,
  defaultNoiseFloor: 0.12,
  speechMargin: 0.08,
});

export interface InterruptedLine {
  readonly ghostId: string;
  readonly spokenCharacters: number;
  readonly heard: string;
  readonly truncated: true;
  readonly at: number;
}

export interface Utterance {
  readonly startedAt: number;
  readonly lastVoiceAt: number;
  readonly ended: boolean;
  readonly endedAt: number | null;
  readonly endedBecause: 'endpoint' | 'max_length' | null;
  readonly interruptedGhost: string | null;
}

export interface RefusedTurn {
  readonly ghostId: string;
  readonly reason: 'candidate_holds_the_floor' | 'ghost_already_speaking';
  readonly at: number;
}

export interface CallState {
  readonly phase: CallPhase;
  readonly speaker: string | null;
  readonly ghostStartedAt: number | null;
  readonly ghostText: string;
  readonly ghostSpokenCharacters: number;
  readonly noiseFloor: number;
  readonly calibrated: boolean;
  readonly candidateUtterance: Utterance | null;
  readonly completedUtterances: readonly Utterance[];
  readonly interrupted: readonly InterruptedLine[];
  readonly refused: readonly RefusedTurn[];
  readonly bargeIns: number;
  readonly timing: CallTiming;
}

export type CallEvent =
  | { type: 'calibrated'; noiseFloor: number }
  | { type: 'ghost_started'; ghostId: string; text?: string }
  | { type: 'ghost_progress'; spokenCharacters: number }
  | { type: 'ghost_finished' }
  | { type: 'speech_detected'; energy: number }
  | { type: 'silence' }
  | { type: 'hangup' }
  | { type: string; [key: string]: unknown };

export function createCall({
  now,
  timing = DEFAULT_TIMING,
}: { now: number; timing?: CallTiming }): CallState {
  void now;
  return {
    phase: 'idle',
    speaker: null,
    ghostStartedAt: null,
    ghostText: '',
    ghostSpokenCharacters: 0,
    noiseFloor: timing.defaultNoiseFloor,
    calibrated: false,
    candidateUtterance: null,
    completedUtterances: [],
    interrupted: [],
    refused: [],
    bargeIns: 0,
    timing,
  };
}

/** Speech, as opposed to the room, or the ghost coming back down the microphone. */
function isSpeech(state: CallState, energy: number): boolean {
  return energy >= state.noiseFloor + state.timing.speechMargin;
}

function endUtterance(
  utterance: Utterance,
  at: number,
  because: 'endpoint' | 'max_length'
): Utterance {
  return { ...utterance, ended: true, endedAt: at, endedBecause: because };
}

/**
 * One event, one new state. Never mutates what it is given, so a caller may
 * keep the whole history and replay it.
 */
export function apply(state: CallState, event: CallEvent, { now }: { now: number }): CallState {
  switch (event.type) {
    case 'calibrated': {
      const floor = Number((event as { noiseFloor?: unknown }).noiseFloor);
      if (!Number.isFinite(floor) || floor < 0) return state;
      return { ...state, noiseFloor: floor, calibrated: true };
    }

    case 'ghost_started': {
      const ghostId = String((event as { ghostId?: unknown }).ghostId ?? '');
      // Full duplex means both sides can be heard, not that both may talk. The
      // candidate holding the floor is the one case a ghost must wait out.
      if (state.phase === 'candidate_speaking') {
        return {
          ...state,
          refused: [...state.refused, { ghostId, reason: 'candidate_holds_the_floor', at: now }],
        };
      }
      if (state.phase === 'ghost_speaking') {
        return {
          ...state,
          refused: [...state.refused, { ghostId, reason: 'ghost_already_speaking', at: now }],
        };
      }
      return {
        ...state,
        phase: 'ghost_speaking',
        speaker: ghostId,
        ghostStartedAt: now,
        ghostText: String((event as { text?: unknown }).text ?? ''),
        ghostSpokenCharacters: 0,
      };
    }

    case 'ghost_progress': {
      if (state.phase !== 'ghost_speaking') return state;
      const spoken = Number((event as { spokenCharacters?: unknown }).spokenCharacters);
      if (!Number.isFinite(spoken) || spoken < 0) return state;
      return { ...state, ghostSpokenCharacters: spoken };
    }

    case 'ghost_finished': {
      if (state.phase !== 'ghost_speaking') return state;
      return {
        ...state,
        phase: 'waiting_for_candidate',
        speaker: null,
        ghostStartedAt: null,
        ghostText: '',
        ghostSpokenCharacters: 0,
      };
    }

    case 'speech_detected': {
      const energy = Number((event as { energy?: unknown }).energy);
      if (!Number.isFinite(energy)) return state;

      if (state.phase === 'ghost_speaking') {
        const since = now - (state.ghostStartedAt ?? now);
        // Inside the echo window, or not loud enough to be a person: this is the
        // ghost's own audio or the room, and the ghost keeps the floor.
        if (since < state.timing.echoWindowMs || !isSpeech(state, energy)) return state;

        const heard = state.ghostText.slice(0, state.ghostSpokenCharacters);
        return {
          ...state,
          phase: 'candidate_speaking',
          speaker: 'candidate',
          ghostStartedAt: null,
          ghostText: '',
          ghostSpokenCharacters: 0,
          bargeIns: state.bargeIns + 1,
          interrupted: [
            ...state.interrupted,
            {
              ghostId: String(state.speaker ?? ''),
              spokenCharacters: state.ghostSpokenCharacters,
              heard,
              truncated: true,
              at: now,
            },
          ],
          candidateUtterance: {
            startedAt: now,
            lastVoiceAt: now,
            ended: false,
            endedAt: null,
            endedBecause: null,
            interruptedGhost: String(state.speaker ?? ''),
          },
        };
      }

      if (!isSpeech(state, energy)) return state;

      if (state.phase === 'candidate_speaking' && state.candidateUtterance) {
        // A turn that has run to the maximum ends here rather than for ever.
        if (now - state.candidateUtterance.startedAt >= state.timing.maxUtteranceMs) {
          const ended = endUtterance(state.candidateUtterance, now, 'max_length');
          return {
            ...state,
            phase: 'idle',
            speaker: null,
            candidateUtterance: ended,
            completedUtterances: [...state.completedUtterances, ended],
          };
        }
        return {
          ...state,
          candidateUtterance: { ...state.candidateUtterance, lastVoiceAt: now },
        };
      }

      return {
        ...state,
        phase: 'candidate_speaking',
        speaker: 'candidate',
        candidateUtterance: {
          startedAt: now,
          lastVoiceAt: now,
          ended: false,
          endedAt: null,
          endedBecause: null,
          interruptedGhost: null,
        },
      };
    }

    case 'silence': {
      if (state.phase !== 'candidate_speaking' || !state.candidateUtterance) return state;
      // A pause is not an ending. Only silence past the endpoint is.
      if (now - state.candidateUtterance.lastVoiceAt < state.timing.endpointSilenceMs) return state;
      const ended = endUtterance(state.candidateUtterance, now, 'endpoint');
      return {
        ...state,
        phase: 'idle',
        speaker: null,
        candidateUtterance: ended,
        completedUtterances: [...state.completedUtterances, ended],
      };
    }

    case 'hangup':
      return { ...state, phase: 'idle', speaker: null, candidateUtterance: null };

    default:
      // An event this version does not know is ignored. A call is the worst
      // place to throw: the candidate is mid-sentence.
      return state;
  }
}
