/**
 * Transcribing the candidate, through Gnani. Plain `fetch` and the documented
 * WebSocket URL: no SDK, no new dependency.
 *
 * Gnani is here rather than a bigger-name provider for one reason: the pilot is
 * one department at an Indian engineering college, and `indic-auto` plus the
 * `*-IN` language codes are what its candidates actually sound like.
 *
 * Two things from their own documentation shape this file. The credential goes
 * in `x-api-key-id`, and streaming from a browser must go through a relay on
 * our own server that adds that header — the page never holds the key. So
 * `gnaniStreamRequest` returns two things: the upstream request, which carries
 * the key and stays on the server, and a `browserRelay` descriptor, which is
 * what the page is allowed to see. A test asserts the key is absent from it.
 *
 * A transcript is untrusted input twice over: it is a candidate's words, and it
 * has been through a provider's model on the way. It is returned as a string
 * and handed to the engine as data, exactly like typed text.
 */

import { pacmanEnabled } from '@/lib/pacman/config';

const DEFAULT_STREAM_URL = 'wss://api.vachana.ai/stt/v3/stream';
const DEFAULT_REST_URL = 'https://api.vachana.ai/stt/v3/transcribe';
const MODEL = 'prisma-v3.0';
/** Indian accents, auto-detected across the languages Gnani lists. */
const DEFAULT_LANGUAGE = 'indic-auto';
const SUPPORTED_RATES = Object.freeze([8000, 16000, 44100, 48000]);
const SUPPORTED_LANGUAGES = Object.freeze([
  'indic-auto', 'hi-IN', 'en-IN', 'bn-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'gu-IN', 'pa-IN',
]);
const REQUEST_TIMEOUT_MS = 15_000;

export class SttUnavailableError extends Error {
  readonly code = 'PACMAN_STT_UNAVAILABLE';
  constructor(message = 'We could not hear that. Type it instead, or try again.') {
    super(message);
    this.name = 'SttUnavailableError';
  }
}

type Env = Record<string, string | undefined>;

type FetchLike = (url: string, init: Record<string, unknown>) => Promise<{
  ok?: boolean;
  status?: number;
  json?: () => Promise<unknown>;
}>;

export interface StreamRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /**
   * What the browser may be told: where our own relay is and what audio to
   * send it. No credential, because the page is not allowed one.
   */
  readonly browserRelay: {
    readonly path: string;
    readonly sampleRate: number;
    readonly language: string;
  };
}

function language(env: Env): string {
  const chosen = (env.GNANI_LANGUAGE ?? '').trim() || DEFAULT_LANGUAGE;
  return SUPPORTED_LANGUAGES.includes(chosen) ? chosen : DEFAULT_LANGUAGE;
}

/**
 * The upstream streaming request. Built on the server and never serialised to a
 * client: `browserRelay` is the part a page may have.
 */
export function gnaniStreamRequest(env: Env, { sampleRate }: { sampleRate: number }): StreamRequest {
  if (!SUPPORTED_RATES.includes(sampleRate)) {
    throw new Error(`Unsupported sample rate ${sampleRate}. Gnani accepts ${SUPPORTED_RATES.join(', ')}.`);
  }
  const key = (env.GNANI_API_KEY ?? '').trim();
  if (!key) throw new SttUnavailableError();
  const chosen = language(env);

  return {
    url: (env.GNANI_STREAM_URL ?? '').trim() || DEFAULT_STREAM_URL,
    headers: {
      'x-api-key-id': key,
      model: MODEL,
      language_code: chosen,
      'x-sample-rate': String(sampleRate),
    },
    browserRelay: { path: '/api/pacman/stt', sampleRate, language: chosen },
  };
}

/**
 * One chunk of audio, transcribed. Returns the text, or throws. A failure is
 * never an empty transcript: silence and "we could not hear you" mean different
 * things to a candidate mid-answer.
 */
export async function transcribeChunk(
  audio: Uint8Array,
  {
    env = process.env as Env,
    fetchImpl = fetch as unknown as FetchLike,
    timeoutMs = REQUEST_TIMEOUT_MS,
  }: { env?: Env; fetchImpl?: FetchLike; timeoutMs?: number } = {}
): Promise<string> {
  if (!pacmanEnabled(env)) throw new SttUnavailableError();
  const key = (env.GNANI_API_KEY ?? '').trim();
  if (!key) throw new SttUnavailableError();

  const url = (env.GNANI_STT_URL ?? '').trim() || DEFAULT_REST_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'x-api-key-id': key,
        model: MODEL,
        language_code: language(env),
        'Content-Type': 'application/octet-stream',
        Accept: 'application/json',
      },
      body: audio,
      signal: controller.signal,
    });
  } catch {
    throw new SttUnavailableError();
  } finally {
    clearTimeout(timer);
  }

  if (!response?.ok) throw new SttUnavailableError();

  let payload: unknown;
  try {
    payload = await response.json?.();
  } catch {
    throw new SttUnavailableError();
  }

  const transcript = (payload as { transcript?: unknown })?.transcript;
  if (typeof transcript !== 'string' || transcript.trim().length === 0) throw new SttUnavailableError();
  return transcript;
}
