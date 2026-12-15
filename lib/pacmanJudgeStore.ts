/**
 * Scoring a finished round, exactly once.
 *
 * The Judge is slow by nature: about 1,500 reasoning tokens before it writes a
 * character. That is why it never runs inside the request that takes a
 * candidate's last turn — a candidate would sit on a spinner for most of a
 * minute at the moment the round ends. The end screen asks for a score
 * separately and is told to come back if one is not ready.
 *
 * Scoring once is the part that needs care. A round can reach its end from two
 * concurrent turns, and a candidate can reload the end screen as often as they
 * like, so "the round has ended" is not a safe trigger on its own. The claim is
 * a conditional write: whoever wins `judgeClaimedAt: null` does the model call
 * and everyone else reads what was stored. A read-then-write would let two
 * callers both see "unclaimed" and both pay for a call.
 *
 * A failed call releases the claim. Otherwise one timeout would leave a round
 * permanently unscorable, which is worse than paying for a second attempt.
 */

import PacmanSession from '@/models/pacmanSession';
import { askNim } from '@/lib/nimClient';
import { buildJudgeMessages } from '@/lib/pacman/judgePrompt';
import { judgeTranscript, parseJudgePayload, type JudgeResult } from '@/lib/pacman/judge';
import { JUDGE_MAX_TOKENS, JUDGE_TIMEOUT_MS } from '@/lib/pacman/config';

export class RoundNotEndedError extends Error {
  readonly code = 'PACMAN_ROUND_NOT_ENDED';
  constructor() {
    super('This round has not finished yet.');
    this.name = 'RoundNotEndedError';
  }
}

export class JudgeNotReadyError extends Error {
  readonly code = 'PACMAN_JUDGE_NOT_READY';
  constructor() {
    super('The notes on this round are still being written. Check back in a moment.');
    this.name = 'JudgeNotReadyError';
  }
}

interface StoredTurn {
  speaker: string;
  name: string;
  text: string;
}

interface StoredJudge {
  scored?: boolean;
  perGhost?: unknown;
}

function resultFrom(stored: StoredJudge | null | undefined): JudgeResult | null {
  if (!stored || stored.scored !== true || !stored.perGhost) return null;
  // Rebuilt through the same parser that accepted it, so a document edited by
  // hand cannot put a shape into a view that the views do not expect.
  const payload = parseJudgePayload(JSON.stringify({ perGhost: stored.perGhost }));
  if (!payload) return null;
  return judgeTranscript([], payload);
}

/** The stored score for a candidate's most recent round, or null. */
export async function storedJudge(studentId: string): Promise<JudgeResult | null> {
  const document = await PacmanSession
    .findOne({ studentId })
    .sort({ lastTurnAt: -1 })
    .select('+judge status')
    .lean<{ status: string; judge?: StoredJudge | null } | null>();
  if (!document) return null;
  return resultFrom(document.judge);
}

/**
 * Score the candidate's most recent round if it has ended and nobody else is
 * already doing it. Returns the result, or throws: `RoundNotEndedError` while
 * the round is still running, `JudgeNotReadyError` when another caller holds
 * the claim.
 */
export async function judgeFinishedRound(studentId: string): Promise<JudgeResult> {
  const document = await PacmanSession
    .findOne({ studentId })
    .sort({ lastTurnAt: -1 })
    .select('+judge status turns scenario')
    .lean<{
      _id: unknown;
      status: string;
      turns: StoredTurn[];
      scenario?: { title?: string };
      judge?: StoredJudge | null;
    } | null>();

  if (!document) throw new RoundNotEndedError();
  if (document.status !== 'ended') throw new RoundNotEndedError();

  const already = resultFrom(document.judge);
  if (already) return already;

  // The claim. Conditional on nobody holding it, and on the round still being
  // ended, so this cannot score a round that was somehow reopened.
  const claim = await PacmanSession.updateOne(
    { _id: document._id, studentId, status: 'ended', judgeClaimedAt: null },
    { $set: { judgeClaimedAt: new Date() } },
  );
  if (claim.modifiedCount !== 1) {
    // Somebody else won the claim. They may have finished since this read.
    const fresh = await storedJudge(studentId);
    if (fresh) return fresh;
    throw new JudgeNotReadyError();
  }

  try {
    const messages = buildJudgeMessages(document.turns ?? []).map((message) => ({
      role: message.role,
      content: message.content,
    }));
    const raw = await askNim(messages, { maxTokens: JUDGE_MAX_TOKENS, timeoutMs: JUDGE_TIMEOUT_MS });
    const payload = parseJudgePayload(raw);
    const result = judgeTranscript(document.turns ?? [], payload);

    await PacmanSession.updateOne(
      { _id: document._id, studentId },
      { $set: { judge: { scored: result.scored, perGhost: result.perGhost }, judgedAt: new Date() } },
    );
    return result;
  } catch (error) {
    // Release the claim: a round stuck unscored for ever is worse than paying
    // for one more attempt.
    await PacmanSession.updateOne({ _id: document._id, studentId }, { $set: { judgeClaimedAt: null } });
    throw error;
  }
}
