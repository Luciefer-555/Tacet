/**
 * Consent, before any debate round starts.
 *
 * The screen names every outside service the round talks to and what reaches
 * it, because "we may share data with third parties" tells a candidate nothing
 * they can act on. Text processing is required to play at all; voice is two
 * separate switches, both off by default, and the recording switch says plainly
 * that it covers everyone who can be heard — a candidate cannot consent on
 * behalf of someone else in the room, so they are told that is what they are
 * being asked to confirm.
 *
 * Audio is not stored. The transcript is, and it follows the ordinary retention
 * policy in `lib/dataRetention.ts`.
 *
 * `CONSENT_VERSION` is deliberately a number that invalidates old records: if
 * the providers or what is sent to them change, previously given consent was
 * given to a different question and does not carry over.
 */

export const CONSENT_VERSION = 1;

/** Audio is transcribed in flight and dropped. Nothing stores it. */
export const AUDIO_STORED_BY_DEFAULT = false;

export interface ThirdPartyProvider {
  readonly name: string;
  readonly purpose: string;
  /** What leaves TACET for this provider, in words a candidate can check. */
  readonly dataSent: string;
  readonly phase: 'text' | 'voice';
}

export const PACMAN_PROVIDERS: readonly ThirdPartyProvider[] = Object.freeze([
  Object.freeze({
    name: 'NVIDIA NIM',
    purpose: 'Writes what the four ghosts say, and marks the transcript afterwards.',
    dataSent: 'The scenario, the conversation so far, and what you type. Not your name, your email or your college.',
    phase: 'text' as const,
  }),
  Object.freeze({
    name: 'ElevenLabs',
    purpose: 'Speaks the ghosts aloud, one voice each.',
    dataSent: 'The text a ghost is about to say. Nothing you said, and nothing that identifies you.',
    phase: 'voice' as const,
  }),
  Object.freeze({
    name: 'Gnani',
    purpose: 'Turns what you say into text so the round can continue in speech.',
    dataSent: 'Your speech audio while you are speaking. It is transcribed and not stored by TACET.',
    phase: 'voice' as const,
  }),
]);

export interface ConsentItem {
  readonly id: 'model_processing' | 'voice_processing' | 'recording';
  readonly text: string;
  readonly required: boolean;
  readonly defaultOn: boolean;
}

export function consentItems(): readonly ConsentItem[] {
  return Object.freeze([
    Object.freeze({
      id: 'model_processing' as const,
      text: 'Send the scenario, this conversation and what I type to NVIDIA NIM so the round can run, and keep the transcript under the usual twelve-month retention.',
      required: true,
      defaultOn: false,
    }),
    Object.freeze({
      id: 'voice_processing' as const,
      text: 'Also use voice: send the ghosts’ lines to ElevenLabs to be spoken, and my speech to Gnani to be transcribed. My audio is not stored.',
      required: false,
      defaultOn: false,
    }),
    Object.freeze({
      id: 'recording' as const,
      text: 'I understand this round captures speech from the microphone, so it covers everyone who can be heard on the call, not only me, and I confirm everyone present agrees.',
      required: false,
      defaultOn: false,
    }),
  ]);
}

export interface ConsentRecord {
  readonly version: number;
  readonly at: string;
  readonly model_processing: boolean;
  readonly voice_processing: boolean;
  readonly recording: boolean;
}

/**
 * A consent record from a submitted form. Only the three known switches are
 * read; anything else a client sends is dropped rather than stored, so a
 * consent document can never carry free text from a candidate.
 */
export function recordedConsent(
  given: Readonly<Record<string, unknown>>,
  now: Date = new Date()
): ConsentRecord {
  return {
    version: CONSENT_VERSION,
    at: now.toISOString(),
    model_processing: given.model_processing === true,
    voice_processing: given.voice_processing === true,
    recording: given.recording === true,
  };
}

export function consentSatisfied(
  record: ConsentRecord | null | undefined,
  { voice }: { voice: boolean }
): boolean {
  if (!record) return false;
  if (record.version !== CONSENT_VERSION) return false;
  if (!record.model_processing) return false;
  if (!voice) return true;
  return record.voice_processing && record.recording;
}

export function consentRefusal() {
  return {
    status: 403 as const,
    code: 'PACMAN_CONSENT_REQUIRED' as const,
    message: 'Agree to the consent screen before starting a round.',
  };
}
