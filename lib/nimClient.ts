/**
 * The assistant's only outbound call (spec 4): NVIDIA NIM, directly.
 *
 * Deliberately thin and deliberately not through the ranking service: that path
 * runs AutoGen group chats whose python suite cannot be exercised on this
 * machine, and a student asking a tutor a question does not need a multi-agent
 * pipeline.
 *
 * It fails closed. With no key, no network, an error status or an empty reply,
 * the caller gets `AssistantUnavailableError` and the student is told the
 * assistant is unavailable — nothing is ever logged as though the model had
 * answered. The service's own error body is not passed on: it can carry
 * credential material, and it means nothing to a student.
 */

import { ASSISTANT_MAX_OUTPUT_TOKENS } from './aiRound';

const NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

/**
 * The endpoint, with a test seam. `NVIDIA_NIM_URL` lets the API suite point the
 * assistant at a local stand-in, the way `JUDGE0_URL` already does for the
 * sandbox. In production the override is ignored unless it is HTTPS, so a
 * mis-set variable cannot send a student's code over plain HTTP.
 */
function endpointFrom(env: Record<string, string | undefined>): string {
  const override = (env.NVIDIA_NIM_URL ?? '').trim();
  if (!override) return NIM_ENDPOINT;
  if (env.NODE_ENV === 'production' && !override.startsWith('https://')) return NIM_ENDPOINT;
  return override;
}
export const NIM_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

/** The model is asked for at most ASSISTANT_MAX_OUTPUT_TOKENS; this bounds what we store. */
const REPLY_MAX_CHARS = 8000;
const REQUEST_TIMEOUT_MS = 20_000;

export class AssistantUnavailableError extends Error {
  readonly code = 'ASSISTANT_UNAVAILABLE';

  constructor(message = 'The assistant is unavailable right now. Carry on without it.') {
    super(message);
    this.name = 'AssistantUnavailableError';
  }
}

type FetchLike = (url: string, init: Record<string, unknown>) => Promise<{
  ok?: boolean;
  status?: number;
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
}>;

export interface NimMessage {
  role: 'system' | 'user';
  content: string;
}

/**
 * One question to the assistant. Returns its reply, or throws
 * `AssistantUnavailableError`.
 */
export async function askNim(
  messages: NimMessage[],
  {
    env = process.env as Record<string, string | undefined>,
    fetchImpl = fetch as unknown as FetchLike,
    timeoutMs = REQUEST_TIMEOUT_MS,
    maxTokens = ASSISTANT_MAX_OUTPUT_TOKENS,
  }: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
    /**
     * The output budget. It exists because the configured model is a reasoning
     * model: `max_tokens` caps hidden reasoning and visible content together,
     * so a caller whose answer is long, or whose question makes the model think
     * for longer, must ask for more or it gets an empty string. A nonsense
     * value falls back to the shared budget rather than to zero.
     */
    maxTokens?: number;
  } = {}
): Promise<string> {
  // No hardcoded fallback, and no request attempted without a key (AGENTS rule 7).
  const key = (env.NVIDIA_API_KEY ?? '').trim();
  if (!key) {
    throw new AssistantUnavailableError('The assistant is not configured on this server.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchImpl(endpointFrom(env), {
      method: 'POST',
      headers: {
        // The key travels in this header and nowhere else: never in the URL,
        // never in the body, never in a log line.
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: NIM_MODEL,
        messages,
        temperature: 0.2,
        max_tokens: Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : ASSISTANT_MAX_OUTPUT_TOKENS,
        stream: false,
      }),
      signal: controller.signal,
    });
  } catch {
    // The underlying message can name hosts and internals; the student gets the
    // one sentence that is true and useful.
    throw new AssistantUnavailableError();
  } finally {
    clearTimeout(timer);
  }

  if (!response?.ok) {
    throw new AssistantUnavailableError();
  }

  let payload: unknown;
  try {
    payload = await response.json?.();
  } catch {
    throw new AssistantUnavailableError();
  }

  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> })?.choices;
  const content = choices?.[0]?.message?.content;
  const reply = typeof content === 'string' ? content.trim() : '';
  if (reply.length === 0) throw new AssistantUnavailableError();

  return reply.slice(0, REPLY_MAX_CHARS);
}
