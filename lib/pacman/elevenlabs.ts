/**
 * Speaking a ghost's line, through ElevenLabs. Plain `fetch`: no SDK, no new
 * dependency.
 *
 * The two-key rule, and why it is not "retry on failure". Key 2 exists for the
 * cases where key 1 is the problem — it has been revoked, disabled, or the
 * provider is down for the account it belongs to. A 429 is a different thing
 * entirely: the account is being rate limited, and presenting a second key
 * would be using two budgets to get around one limit. So a 429 backs off and
 * the candidate is told to try again in a moment; it never reaches for key 2.
 *
 * Nothing here logs, and no provider error body is passed on. A provider's own
 * message about a bad key can quote the key.
 */

import { pacmanEnabled } from '@/lib/pacman/config';
import { voiceForGhost } from '@/lib/pacman/voice';
import type { GhostId } from '@/lib/pacman/roles';

const DEFAULT_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
const REQUEST_TIMEOUT_MS = 15_000;
const MODEL = 'eleven_turbo_v2_5';

export class VoiceUnavailableError extends Error {
  readonly code = 'PACMAN_VOICE_UNAVAILABLE';
  constructor(message = 'The ghosts have lost their voices. The round still works in text.') {
    super(message);
    this.name = 'VoiceUnavailableError';
  }
}

export class VoiceRateLimitedError extends Error {
  readonly code = 'PACMAN_VOICE_RATE_LIMITED';
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super('The ghosts are speaking over each other. Try that again in a moment.');
    this.name = 'VoiceRateLimitedError';
    this.retryAfterMs = retryAfterMs;
  }
}

type Env = Record<string, string | undefined>;

type FetchLike = (url: string, init: Record<string, unknown>) => Promise<{
  ok?: boolean;
  status?: number;
  headers?: { get: (name: string) => string | null };
  arrayBuffer?: () => Promise<ArrayBuffer>;
}>;

function endpoint(env: Env): string {
  const override = (env.ELEVENLABS_URL ?? '').trim();
  if (!override) return DEFAULT_URL;
  // In production an override has to be HTTPS, so a mis-set variable cannot
  // send a request, and its key, over plain HTTP.
  if (env.NODE_ENV === 'production' && !override.startsWith('https://')) return DEFAULT_URL;
  return override;
}

function retryAfterMs(response: { headers?: { get: (name: string) => string | null } }): number {
  const header = Number(response.headers?.get('retry-after') ?? '');
  if (Number.isFinite(header) && header > 0) return Math.min(header, 60) * 1000;
  return 5_000;
}

/**
 * One line, spoken. Returns the audio bytes, or throws: `VoiceRateLimitedError`
 * when the account is being throttled, `VoiceUnavailableError` for everything
 * else. The caller keeps the round running in text either way.
 */
export async function speakAsGhost(
  id: GhostId,
  text: string,
  {
    env = process.env as Env,
    fetchImpl = fetch as unknown as FetchLike,
    timeoutMs = REQUEST_TIMEOUT_MS,
  }: { env?: Env; fetchImpl?: FetchLike; timeoutMs?: number } = {}
): Promise<ArrayBuffer> {
  if (!pacmanEnabled(env)) throw new VoiceUnavailableError();

  const keys = [env.ELEVENLABS_API_KEY_1, env.ELEVENLABS_API_KEY_2]
    .map((key) => (key ?? '').trim())
    .filter((key) => key.length > 0);
  // No key, no request. Nothing is attempted and nothing is logged.
  if (keys.length === 0) throw new VoiceUnavailableError();

  const { voiceId } = voiceForGhost(id, env);
  const url = `${endpoint(env)}/${encodeURIComponent(voiceId)}`;

  for (let attempt = 0; attempt < keys.length; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          // The key travels in this header and nowhere else: never in the URL,
          // never in the body, never in a log line.
          'xi-api-key': keys[attempt],
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({ text, model_id: MODEL, output_format: 'mp3_44100_128' }),
        signal: controller.signal,
      });
    } catch {
      // A network failure is an outage: the next key may belong to a working
      // account, so it is worth one try.
      continue;
    } finally {
      clearTimeout(timer);
    }

    if (response?.ok) {
      const audio = await response.arrayBuffer?.();
      if (audio && audio.byteLength > 0) return audio;
      continue;
    }

    const status = response?.status ?? 0;
    // Throttling is the one case a second key must not answer.
    if (status === 429) throw new VoiceRateLimitedError(retryAfterMs(response ?? {}));
    // 401 and 403 are this key's problem; 5xx is the provider's. Both are worth
    // the other key. Anything else is ours, and a second key will not fix it.
    const worthOtherKey = status === 401 || status === 403 || status >= 500;
    if (!worthOtherKey) break;
  }

  throw new VoiceUnavailableError();
}
