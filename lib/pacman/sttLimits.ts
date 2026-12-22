/**
 * What may be uploaded for transcription.
 *
 * Checked before anything reaches a provider, because an upload refused here
 * costs nothing and an upload refused by Gnani costs a request and a wait. The
 * caps follow from the turn-taking machine's own maximum utterance rather than
 * from a round number, so a candidate who genuinely talks for the full length
 * of a turn is never cut off by a limit set somewhere else.
 */

/** The longest single answer the turn-taking machine will let anyone give. */
export const MAX_UTTERANCE_SECONDS = 90;

/**
 * 16 kHz 16-bit mono is about 32 kB a second. This is that for a full-length
 * utterance, with headroom for a container and for a browser that records at a
 * higher rate than it was asked to.
 */
export const MAX_AUDIO_BYTES = MAX_UTTERANCE_SECONDS * 32_000 + 512 * 1024;

const ALLOWED_AUDIO = Object.freeze([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/flac',
]);

export interface AudioRefusal {
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

/** Null when the upload is acceptable, otherwise why it is not. */
export function audioRefusal({
  bytes,
  contentType,
}: { bytes: number; contentType: string | null | undefined }): AudioRefusal | null {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return { status: 400, code: 'PACMAN_AUDIO_EMPTY', message: 'We did not hear anything. Try again.' };
  }
  if (bytes > MAX_AUDIO_BYTES) {
    return { status: 413, code: 'PACMAN_AUDIO_TOO_LARGE', message: 'That answer was too long to send. Keep it under a minute and a half.' };
  }
  // The parameters after the semicolon are the codec, which varies by browser.
  const base = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO.includes(base)) {
    return { status: 415, code: 'PACMAN_AUDIO_TYPE', message: 'That is not an audio recording we can read.' };
  }
  return null;
}

/**
 * What a candidate is told when their speech did not come back as text. The
 * typed answer box is always on screen, so the message points them at it.
 */
export const STT_FALLBACK_MESSAGE = 'We could not hear that. Type it instead, or try again.';

/**
 * The message for a failed upload: the server's own when it sent a readable
 * one, otherwise the fallback. Never empty, because a failed upload that shows
 * nothing looks like the app ignoring the candidate.
 */
export function sttFailureMessage(payload: unknown): string {
  const error = (payload as { error?: unknown } | null | undefined)?.error;
  return typeof error === 'string' && error.trim().length > 0 ? error : STT_FALLBACK_MESSAGE;
}
