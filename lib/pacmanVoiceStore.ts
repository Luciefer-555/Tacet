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

export class PacmanTurnNotFoundError extends Error {
  readonly code = 'PACMAN_TURN_NOT_FOUND';
  constructor() {
    super('That line is not in this round.');
    this.name = 'PacmanTurnNotFoundError';
  }
}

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
    .lean<{ _id: unknown; turns: SpokenTurn[]; ttsCharacters?: number } | null>();

  const turn = document?.turns?.[turnIndex];
  // A turn that is not there, or that is the candidate's own words rather than
  // a ghost's, is a missing line and is answered as one. It must not be
  // reported as a spent budget: nothing has been spent, retrying the right
  // index would work, and conflating the two hides a genuinely spent budget.
  if (!turn || turn.speaker === 'candidate' || !GHOST_IDS.includes(turn.speaker as GhostId)) {
    throw new PacmanTurnNotFoundError();
  }

  const used = document?.ttsCharacters ?? 0;
  if (!withinTtsBudget(used, turn.text, process.env)) throw new PacmanTtsBudgetError();

  const ghostId = turn.speaker as GhostId;
  const audio = await speakAsGhost(ghostId, turn.text);

  // Charged after the provider answered, so a failed call costs the candidate
  // nothing from their budget.
  // Scoped to the document that was read, not to {studentId}: updateOne picks
  // one matching document arbitrarily, so a candidate with an older session
  // could have the charge land there while the round being checked never rose.
  // The budget would then never bind. studentId stays in the filter so the
  // write cannot touch another candidate's round even if an id were wrong.
  await PacmanSession.updateOne(
    { _id: document._id, studentId },
    { $inc: { ttsCharacters: turn.text.length } },
  );
  return { audio, ghostId };
}
