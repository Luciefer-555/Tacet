/**
 * Database access for a debate round, and the only place that touches the
 * `PacmanSession` collection. The API routes go through here, which keeps the
 * `app/api` model-import ratchet honest and keeps the ownership rule in one
 * place: every read and write below is scoped to one student's own id, so there
 * is no path where a candidate reaches another candidate's transcript.
 *
 * The model is the only thing persisted; the ghosts' instructions stay in code.
 */

import PacmanSession from '@/models/pacmanSession';
import { AssistantUnavailableError } from '@/lib/nimClient';
import { ghostReply } from '@/lib/pacman/ghostReply';
import { allowPacmanModelCall } from '@/lib/recoveryRateLimit';
import { applyCandidateTurn, startRound, type RoundState, type ReplyFor } from '@/lib/pacman/engine';
import { buildGhostMessages } from '@/lib/pacman/prompt';
import { scenarioForCandidate, SCENARIO_TEMPLATES } from '@/lib/pacman/scenarios';
import { GHOST_IDS } from '@/lib/pacman/roles';
import { variantSeed } from '@/lib/seededVariants';

export class PacmanBusyError extends Error {
  readonly code = 'PACMAN_BUSY';
  constructor() {
    super('You already have a round open. Finish it, or try again in a moment.');
    this.name = 'PacmanBusyError';
  }
}

export class PacmanBudgetError extends Error {
  readonly code = 'PACMAN_BUDGET_REACHED';
  constructor() {
    super('The ghosts are busy right now. Try again in a moment.');
    this.name = 'PacmanBudgetError';
  }
}

interface SessionDocument {
  _id: unknown;
  studentId: unknown;
  scenarioTemplateId: string;
  scenarioTitle: string;
  scenarioBlanks: Map<string, string> | Record<string, string>;
  seed: string;
  phase: number;
  twistsDropped: number;
  candidateTurns: number;
  turns: { speaker: string; name: string; text: string; at: string }[];
  ghosts: Record<string, { pushbacksUsed: number; conceded: boolean; yielded: boolean; turnsTaken: number; concededBecause?: string }>;
  status: 'active' | 'ended';
  endedReason: string | null;
  startedAt: Date;
  modelCalls: number;
  injectionAttempts?: { turnIndex: number; patterns: string[] }[];
}

function blanksOf(document: SessionDocument): Record<string, string> {
  const raw = document.scenarioBlanks;
  if (raw instanceof Map) return Object.fromEntries(raw.entries());
  return { ...(raw ?? {}) };
}

/** The stored document, back as the engine's state. */
function toState(document: SessionDocument): RoundState {
  const ghosts = Object.fromEntries(
    GHOST_IDS.map((id) => {
      const stored = document.ghosts?.[id] ?? { pushbacksUsed: 0, conceded: false, yielded: false, turnsTaken: 0 };
      return [id, {
        pushbacksUsed: stored.pushbacksUsed ?? 0,
        conceded: Boolean(stored.conceded),
        yielded: Boolean(stored.yielded),
        turnsTaken: stored.turnsTaken ?? 0,
        concededBecause: stored.concededBecause ?? '',
      }];
    })
  ) as RoundState['ghosts'];

  return {
    sessionId: String(document._id),
    scenario: {
      templateId: document.scenarioTemplateId,
      title: document.scenarioTitle,
      filled: blanksOf(document),
    },
    seed: document.seed,
    ghosts,
    phase: document.phase ?? 1,
    twistsDropped: document.twistsDropped ?? 0,
    turns: (document.turns ?? []).map((turn) => ({
      speaker: turn.speaker as RoundTurnSpeaker,
      name: turn.name,
      text: turn.text,
      at: turn.at,
    })),
    candidateTurns: document.candidateTurns ?? 0,
    status: document.status,
    endedReason: (document.endedReason ?? null) as RoundState['endedReason'],
    startedAt: new Date(document.startedAt ?? Date.now()).toISOString(),
    injectionAttempts: document.injectionAttempts ?? [],
  };
}

type RoundTurnSpeaker = RoundState['turns'][number]['speaker'];

/** The candidate's own open round, or null. Scoped to their id, always. */
export async function activeRound(studentId: string): Promise<RoundState | null> {
  const document = await PacmanSession
    .findOne({ studentId, status: 'active' })
    .select('+injectionAttempts')
    .lean<SessionDocument | null>();
  return document ? toState(document) : null;
}

export async function startRoundForCandidate(
  studentId: string,
  { templateId, voice = false }: { templateId?: string; voice?: boolean } = {}
): Promise<RoundState> {
  const existing = await PacmanSession.findOne({ studentId, status: 'active' }).select('_id').lean();
  if (existing) throw new PacmanBusyError();

  // One scenario per candidate per template, drawn by the seeded-variant
  // mechanism, so a reload cannot shop for an easier room.
  const chosenId = templateId ?? pickTemplateFor(studentId);
  const scenario = scenarioForCandidate(studentId, chosenId);

  try {
    const created = await PacmanSession.create({
      studentId,
      scenarioTemplateId: scenario.templateId,
      scenarioTitle: scenario.title,
      scenarioBlanks: scenario.filled,
      seed: variantSeed(studentId, `pacman:${scenario.templateId}`),
      voice,
      turns: [{
        speaker: 'scenario',
        name: 'The Scenario ghost',
        text: scenario.brief,
        at: new Date().toISOString(),
      }],
    });
    const state = startRound({ sessionId: String(created._id), scenario, seed: created.seed });
    return { ...state, turns: created.turns.map((turn: { speaker: string; name: string; text: string; at: string }) => ({
      speaker: turn.speaker as RoundTurnSpeaker,
      name: turn.name,
      text: turn.text,
      at: turn.at,
    })) };
  } catch (error) {
    // The unique partial index is the real guard: two requests racing both pass
    // the findOne above, and exactly one insert survives.
    if ((error as { code?: number }).code === 11000) throw new PacmanBusyError();
    throw error;
  }
}

/** Deterministic, so the same candidate always gets the same room. */
function pickTemplateFor(studentId: string): string {
  const seed = variantSeed(studentId, 'pacman:template');
  const index = Number.parseInt(seed.slice(0, 8), 16) % SCENARIO_TEMPLATES.length;
  return SCENARIO_TEMPLATES[index].id;
}

/**
 * One candidate turn. The engine decides who speaks and whether the round ends;
 * the model is asked only for the words, and if it cannot answer the turn is
 * refused rather than recorded with a stand-in reply.
 */
export async function takeTurn(studentId: string, text: string): Promise<RoundState> {
  const document = await PacmanSession
    .findOne({ studentId, status: 'active' })
    .select('+injectionAttempts')
    .lean<SessionDocument | null>();
  if (!document) throw new PacmanBusyError();

  const before = toState(document);

  // Who speaks is decided first, by running the transition with a probe reply.
  // The model is then asked only for the lines that will actually be used, and
  // it never gets a say in the transition itself.
  const wanted = plannedReplies(before, text);

  // One token per call, not one per turn. A turn that ends a phase makes two
  // calls — the ghost's reply and the game master's twist — so charging the
  // budget once a turn would let this feature take up to twice its share, which
  // is the whole thing the share exists to prevent.
  const lines: string[] = [];
  // Counted, not logged: how often the model had to be asked twice, and how
  // often it still said nothing. See lib/pacman/ghostReply.ts.
  let replyRetries = 0;
  let replyFallbacks = 0;
  for (const { ghostId, kind } of wanted) {
    if (!await allowPacmanModelCall()) throw new PacmanBudgetError();
    const messages = buildGhostMessages(ghostId, before, text, kind);
    // ghostReply owns the call, the one retry with reasoning off and the fixed
    // line. The budget above is charged per ghost; a retry is charged below.
    const outcome = await ghostReply(
      ghostId,
      messages.map((message) => ({ role: message.role, content: message.content })),
    );
    if (outcome.retried) replyRetries += 1;
    if (outcome.fellBack) replyFallbacks += 1;
    lines.push(outcome.text);
  }

  // Every model call has returned before anything is written, so a provider
  // failure leaves the stored round exactly as it was rather than half-advanced.
  let taken = 0;
  const replyFor: ReplyFor = () => {
    const line = lines[taken];
    taken += 1;
    // There is no stand-in text. Inventing a ghost's line would put words in
    // its mouth, and falling back to the prompt would put the hidden brief into
    // a transcript the candidate reads.
    if (typeof line !== 'string') throw new AssistantUnavailableError();
    return line;
  };

  const after = applyCandidateTurn(before, text, { replyFor });

  await PacmanSession.updateOne(
    { _id: document._id, studentId, status: 'active' },
    {
      $set: {
        phase: after.phase,
        twistsDropped: after.twistsDropped,
        candidateTurns: after.candidateTurns,
        turns: after.turns,
        ghosts: after.ghosts,
        status: after.status,
        endedReason: after.endedReason,
        injectionAttempts: after.injectionAttempts,
        lastTurnAt: new Date(),
      },
      // Counts only. A retry is a second request, so it is a model call too.
      $inc: {
        modelCalls: lines.length + replyRetries,
        ghostReplyRetries: replyRetries,
        ghostReplyFallbacks: replyFallbacks,
      },
    }
  );

  return after;
}

type PlannedReply = Pick<Parameters<ReplyFor>[0], 'ghostId' | 'kind'>;

/**
 * Which ghosts speak on this turn, in order. A dry run of the same pure
 * transition the real one uses, so the plan cannot drift from what happens.
 */
function plannedReplies(state: RoundState, text: string): readonly PlannedReply[] {
  const wanted: PlannedReply[] = [];
  applyCandidateTurn(state, text, {
    replyFor: ({ ghostId, kind }) => {
      wanted.push({ ghostId, kind });
      return 'probe. probe.';
    },
  });
  return wanted;
}

export { AssistantUnavailableError };
