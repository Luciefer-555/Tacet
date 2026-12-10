/**
 * Speaking a line that is already in a candidate's own transcript.
 *
 * The line is read from the stored round rather than taken from the request, so
 * the only thing a candidate can have spoken is something a ghost actually
 * said to them. The character budget is charged against the round, so a
 * candidate replaying the same line cannot run up an unbounded bill.
 */

import PacmanSession from '@/models/pacmanSession';
import { speakAsGhost } from '@/lib/pacman/elevenlabs';
import { withinTtsBudget } from '@/lib/pacman/voice';
import { GHOST_IDS, type GhostId } from '@/lib/pacman/roles';

export class PacmanTtsBudgetError extends Error {
  readonly code = 'PACMAN_TTS_BUDGET_REACHED';
  constructor() {
    super('This round has used up its spoken audio. The text is all still here.');
    this.name = 'PacmanTtsBudgetError';
  }
}

interface SpokenTurn {
  speaker: string;
  text: string;
}

export async function speakGhostLine(
  studentId: string,
  turnIndex: number
): Promise<{ audio: ArrayBuffer; ghostId: GhostId }> {
  const document = await PacmanSession
    .findOne({ studentId })
    .sort({ lastTurnAt: -1 })
    .select('turns ttsCharacters')
    .lean<{ turns: SpokenTurn[]; ttsCharacters?: number } | null>();

  const turn = document?.turns?.[turnIndex];
  // A candidate asking for a turn that is not theirs, or not a ghost's, gets
  // the same generic answer as one asking for a round that does not exist.
  if (!turn || turn.speaker === 'candidate' || !GHOST_IDS.includes(turn.speaker as GhostId)) {
    throw new PacmanTtsBudgetError();
  }

  const used = document?.ttsCharacters ?? 0;
  if (!withinTtsBudget(used, turn.text, process.env)) throw new PacmanTtsBudgetError();

  const ghostId = turn.speaker as GhostId;
  const audio = await speakAsGhost(ghostId, turn.text);

  // Charged after the provider answered, so a failed call costs the candidate
  // nothing from their budget.
  await PacmanSession.updateOne({ studentId, 'turns.0': { $exists: true } }, { $inc: { ttsCharacters: turn.text.length } });
  return { audio, ghostId };
}
