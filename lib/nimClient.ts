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
 * assistant at a local stand-in, the way `TACET_TEST_RUNNER_URL` does for the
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

export interface NimOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** Output budget, including any hidden reasoning tokens. */
  maxTokens?: number;
  /**
   * Filled in with what the provider said about why it stopped, and whether it
   * answered with nothing. An out parameter rather than a wider return type, so
   * every existing caller keeps its signature and sends the same bytes: only
   * the Pac-Man ghost path acts on this, by retrying.
   */
  meta?: { finishReason?: string; emptyReply?: boolean };
}

/** Get a shared-model reply or reject with AssistantUnavailableError. */
export function askNim(messages: NimMessage[], options?: NimOptions): Promise<string> {
  return requestNim(messages, options, { model: NIM_MODEL });
}

/**
 * The ghost's reasoning is off by default: the live eval on a6a7099 showed
 * median time to first content of 465ms off against 5,731ms on, too slow for a
 * spoken debate.
 *
 * `on` and `off` are canonical and the ones PACMAN_RUNBOOK.md documents.
 * `true`/`1` and `false`/`0` are accepted because an operator who has set a
 * dozen other boolean variables will reach for them.
 */
const THINKING_ON_VALUES: ReadonlySet<string> = new Set(['on', 'true', '1']);
const THINKING_OFF_VALUES: ReadonlySet<string> = new Set(['off', 'false', '0']);

/**
 * One warning per process for a value nobody recognises. Module-level, so a
 * mis-set variable does not print on every ghost turn of every round - a
 * warning that repeats is one an operator learns to scroll past.
 */
let warnedAboutThinking = false;

/** Clears the once-per-process warning. For tests only. */
export function resetGhostThinkingWarning(): void {
  warnedAboutThinking = false;
}

/** The shared client and its other callers never read Pac-Man's overrides. */
export function pacmanGhostModelSettings(env: Record<string, string | undefined>) {
  const raw = env.PACMAN_GHOST_THINKING?.trim().toLowerCase() ?? '';
  const thinkingOn = THINKING_ON_VALUES.has(raw);
  // Unset is the default and says nothing. A value we do not recognise gets the
  // default too, but it is a configuration mistake, and an operator who sees no
  // warning assumes it took effect. The variable is named, the value never is:
  // it is operator-supplied text and this line goes to the server log.
  if (raw !== '' && !thinkingOn && !THINKING_OFF_VALUES.has(raw) && !warnedAboutThinking) {
    warnedAboutThinking = true;
    console.warn(
      'PACMAN_GHOST_THINKING is set to a value this build does not recognise, so the ghost reasoning is left off. Use "on" to turn it on.',
    );
  }
  return {
    model: env.PACMAN_GHOST_MODEL?.trim() || NIM_MODEL,
    ...(thinkingOn ? {} : { chat_template_kwargs: { enable_thinking: false } }),
  };
}

export function askPacmanGhost(messages: NimMessage[], options?: NimOptions): Promise<string> {
  return requestNim(messages, options, pacmanGhostModelSettings(options?.env ?? process.env));
}

async function requestNim(
  messages: NimMessage[],
  {
    env = process.env,
    fetchImpl = fetch as unknown as FetchLike,
    timeoutMs = REQUEST_TIMEOUT_MS,
    maxTokens = ASSISTANT_MAX_OUTPUT_TOKENS,
    meta,
  }: NimOptions = {},
  modelSettings: ReturnType<typeof pacmanGhostModelSettings>,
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
        ...modelSettings,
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

  const choices = (payload as { choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }> })?.choices;
  const content = choices?.[0]?.message?.content;
  if (meta) {
    const reason = choices?.[0]?.finish_reason;
    if (typeof reason === 'string') meta.finishReason = reason;
  }
  const reply = typeof content === 'string' ? content.trim() : '';
  if (reply.length === 0) {
    // The provider answered; it just said nothing. A caller that can do
    // something about that needs to tell this apart from a refusal, a timeout
    // or an unreachable host, and the error message is the same for all of them.
    if (meta) meta.emptyReply = true;
    throw new AssistantUnavailableError();
  }

  return reply.slice(0, REPLY_MAX_CHARS);
}
