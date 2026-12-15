/**
 * The only place in this application that can open a microphone.
 *
 * Keeping it to one module is the point. A test that clicks through the consent
 * screen and then checks no microphone opened proves only that one path behaves;
 * what has to be true is that there is nowhere else such a call could be added
 * without a test noticing. So `getUserMedia` appears exactly here, a unit test
 * asserts that, and consent is a required argument rather than an assumption a
 * caller makes - a caller without a consent record cannot even express the call.
 *
 * The refusal happens before any browser API is touched, so the gate holds on a
 * server render and in a test process where no `navigator` exists at all.
 */

export class MicConsentError extends Error {
  readonly code = 'PACMAN_MIC_CONSENT_REQUIRED';
  constructor() {
    super('Voice consent has not been given for this round.');
    this.name = 'MicConsentError';
  }
}

export class MicUnavailableError extends Error {
  readonly code = 'PACMAN_MIC_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'MicUnavailableError';
  }
}

export interface MicGrant {
  /** The candidate ticked the voice box, as the server recorded it. */
  readonly voice: boolean;
  /** The consent version that tick was given against. */
  readonly consentVersion: number;
}

/** What is asked of the browser: mono, 16 kHz, with the platform's own cleanup. */
export const MIC_CONSTRAINTS = Object.freeze({
  audio: {
    channelCount: 1,
    sampleRate: 16_000,
    // The browser's own echo cancellation, noise suppression and gain control
    // are better than anything written here and cost nothing. The call's own
    // echo guard sits on top of them, because they are hints and not promises:
    // a platform may ignore any of these three.
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
  video: false,
});

/**
 * Open the microphone, having been shown that consent was given.
 *
 * Throws `MicConsentError` when it was not, and `MicUnavailableError` when the
 * browser has no microphone or the person declined the browser's own prompt -
 * which is their answer, and is not retried.
 */
export async function openMicrophone(grant: MicGrant | null | undefined): Promise<MediaStream> {
  if (!grant || grant.voice !== true || !(grant.consentVersion > 0)) {
    throw new MicConsentError();
  }

  const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (!media?.getUserMedia) {
    throw new MicUnavailableError('This browser cannot record audio. The round works in text.');
  }

  try {
    return await media.getUserMedia(MIC_CONSTRAINTS as MediaStreamConstraints);
  } catch {
    // The browser does not say much, and what it does say is not worth showing.
    throw new MicUnavailableError('The microphone was not available. The round works in text.');
  }
}

/** Stop every track, so the browser's recording indicator actually goes out. */
export function closeMicrophone(stream: MediaStream | null | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
