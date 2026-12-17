/**
 * Getting a line out of a ghost, even when the model returns nothing.
 *
 * Measured live on 2026-12-15: 4 of 36 ghost calls came back empty with the
 * reasoning step on, about one in nine, each after roughly twelve seconds. The
 * configured model caps its hidden reasoning and its visible content under the
 * same `max_tokens`, so a long think can leave nothing for the reply. In a
 * voice call that is twelve seconds of silence followed by nothing.
 *
 * Two steps, in order:
 *
 * 1. Retry once with the reasoning off. It is off by default; when an operator
 *    has turned it on, it is the condition which caused the empty reply, and
 *    off is fast: the same run measured 358ms to first content against 7,277ms.
 * 2. If that is also empty, use a fixed in-character line.
 *
 * The fallback lines carry no number, currency or company. A ghost that invents
 * a figure is arguing with a scenario the candidate never saw, and a silent
 * fallback is the worst place to break that rule, because nobody is watching
 * when it fires.
 *
 * It does not paper over an outage. A provider that refuses, times out or
 * cannot be reached still raises `AssistantUnavailableError`: a ghost talking
 * with nothing behind it is worse than an honest "try that again".
 */

import { askPacmanGhost, AssistantUnavailableError, type NimMessage, type NimOptions } from '@/lib/nimClient';
import { GHOST_REPLY_MAX_TOKENS } from '@/lib/pacman/config';
import { GHOST_IDS, type GhostId } from '@/lib/pacman/roles';

/**
 * What each ghost says when the model gave us nothing twice.
 *
 * In character and deliberately empty of content: each hands the turn back to
 * the candidate rather than asserting anything. They are the only words in this
 * feature that are neither the candidate's, the scenario's nor the model's.
 */
export const NEUTRAL_LINES: Readonly<Record<GhostId, readonly string[]>> = Object.freeze({
  tech: Object.freeze([
    'I want to stay on the engineering risk here. Say that part again, with the number attached?',
    'That is the part I am least sure about. Which bit of it gives way first?',
  ]),
  logic: Object.freeze([
    'I am not following the step in the middle. Put it to me again, in your own order?',
    'Something in that does not join up for me yet. Which part are you most confident about?',
  ]),
  business: Object.freeze([
    'I want to come back to the money on that. Who is carrying it, in your version?',
    'That is the part the finance side will ask about. Say it again with the cost in it?',
  ]),
  scenario: Object.freeze([
    'Hold there a moment. Carry on from where you were.',
    'Let us leave that where it is for now. Go on.',
  ]),
});

const ALL_NEUTRAL: readonly string[] = Object.freeze(GHOST_IDS.flatMap((id) => [...NEUTRAL_LINES[id]]));

/** Whether a stored line is one of ours rather than the model's. */
export function isNeutralLine(text: string): boolean {
  return ALL_NEUTRAL.includes(text.trim());
}

export interface GhostReplyResult {
  readonly text: string;
  /** Whether the first attempt came back empty or truncated. */
  readonly retried: boolean;
  /** Whether both attempts came back empty and a fixed line was used. */
  readonly fellBack: boolean;
}

/**
 * One ghost's line. Raises `AssistantUnavailableError` only when the provider
 * itself failed: an empty reply is handled, an outage is not.
 */
export async function ghostReply(
  id: GhostId,
  messages: readonly NimMessage[],
  {
    env = process.env as Record<string, string | undefined>,
    fetchImpl,
    ask = askPacmanGhost,
    pickLine = (lines: readonly string[]) => lines[0],
  }: {
    env?: Record<string, string | undefined>;
    fetchImpl?: NimOptions['fetchImpl'];
    ask?: (messages: NimMessage[], options?: NimOptions) => Promise<string>;
    /** Which fixed line to use. Injected so a test is not at the mercy of a choice. */
    pickLine?: (lines: readonly string[]) => string;
  } = {},
): Promise<GhostReplyResult> {
  const base: NimOptions = {
    env,
    ...(fetchImpl ? { fetchImpl } : {}),
    maxTokens: GHOST_REPLY_MAX_TOKENS,
  };

  // Attempt one, at whatever the operator configured.
  const first: { finishReason?: string; emptyReply?: boolean } = {};
  try {
    const text = await ask([...messages], { ...base, meta: first });
    // A reply that arrived but was cut off mid-thought is worth replacing with
    // a short whole one, for the same reason an empty one is.
    if (text.length > 0 && first.finishReason !== 'length') {
      return { text, retried: false, fellBack: false };
    }
  } catch (error) {
    if (!(error instanceof AssistantUnavailableError) || first.emptyReply !== true) throw error;
  }

  // Attempt two: reasoning off, which is the condition that caused attempt one
  // to spend its whole budget before writing anything. Forced through the same
  // parser the operator's own setting goes through, so there is one definition
  // of what "off" means.
  const second: { emptyReply?: boolean } = {};
  try {
    const text = await ask([...messages], {
      ...base,
      env: { ...env, PACMAN_GHOST_THINKING: 'off' },
      meta: second,
    });
    if (text.length > 0) return { text, retried: true, fellBack: false };
  } catch (error) {
    if (!(error instanceof AssistantUnavailableError) || second.emptyReply !== true) throw error;
  }

  return { text: pickLine(NEUTRAL_LINES[id]), retried: true, fellBack: true };
}
