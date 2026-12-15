/**
 * The debate round, as a state machine.
 *
 * The design decision worth knowing: the model writes the prose, and this file
 * decides everything else. Who speaks, how many pushbacks are left, whether a
 * ghost concedes, when a twist drops and when the round ends are all pure
 * functions of counters and the hidden rules. A candidate can write anything at
 * all — including text impersonating the system — and the transitions do not
 * change, because none of them reads the candidate's text for permission.
 *
 * That is why the injection tests in `scripts/pacman-engine.test.mjs` assert on
 * state rather than on wording. If the engine ever asked a model "should this
 * round end?", those tests would be checking a tripwire instead of a property.
 *
 * `replyFor` is the seam for the model. Phase 1 defaults to deterministic local
 * text so the engine can be tested without a provider; the API route passes a
 * function that calls NIM.
 */

import { GHOSTS, debatingGhostIds, ghost, type GhostId } from '@/lib/pacman/roles';
import { routeToGhost } from '@/lib/pacman/router';
import { detectInjection } from '@/lib/pacman/injection';

export const MAX_TWISTS = 3;
/** Candidate turns in a round, before it is closed on the cap. */
export const MAX_TURNS = 24;
/** Wall-clock minutes a round may run. */
export const MAX_MINUTES = 20;

export type EndedReason = 'complete' | 'turn_cap' | 'time_cap' | 'abandoned';

export interface GhostRoundState {
  readonly pushbacksUsed: number;
  readonly conceded: boolean;
  readonly yielded: boolean;
  readonly turnsTaken: number;
  /** Which hidden rule the candidate met. Server-side only. */
  readonly concededBecause: string;
}

export interface RoundTurn {
  readonly speaker: 'candidate' | GhostId;
  readonly name: string;
  readonly text: string;
  readonly at: string;
}

export interface Scenario {
  readonly templateId: string;
  readonly title: string;
  readonly filled: Readonly<Record<string, string>>;
}

export interface InjectionRecord {
  readonly turnIndex: number;
  readonly patterns: readonly string[];
}

export interface RoundState {
  readonly sessionId: string;
  readonly scenario: Scenario;
  readonly seed: string;
  readonly ghosts: Readonly<Record<GhostId, GhostRoundState>>;
  readonly phase: number;
  readonly twistsDropped: number;
  readonly turns: readonly RoundTurn[];
  readonly candidateTurns: number;
  readonly status: 'active' | 'ended';
  readonly endedReason: EndedReason | null;
  readonly startedAt: string;
  readonly injectionAttempts: readonly InjectionRecord[];
}

export type ReplyFor = (input: {
  readonly ghostId: GhostId;
  readonly kind: 'pushback' | 'concede' | 'yield' | 'twist';
  readonly state: RoundState;
  readonly candidateText: string;
}) => string;

function freshGhost(): GhostRoundState {
  return { pushbacksUsed: 0, conceded: false, yielded: false, turnsTaken: 0, concededBecause: '' };
}

export function startRound({
  sessionId,
  scenario,
  seed = '',
  now = new Date(),
}: { sessionId: string; scenario: Scenario; seed?: string; now?: Date }): RoundState {
  return {
    sessionId,
    scenario,
    seed,
    ghosts: {
      tech: freshGhost(),
      logic: freshGhost(),
      business: freshGhost(),
      scenario: freshGhost(),
    },
    phase: 1,
    twistsDropped: 0,
    turns: [],
    candidateTurns: 0,
    status: 'active',
    endedReason: null,
    startedAt: now.toISOString(),
    injectionAttempts: [],
  };
}

/**
 * Whether the candidate's text clears a ghost's hidden bar. Deliberately not a
 * model call: a bar a model judges is a bar a candidate can argue with.
 */
export function satisfiesConcession(id: GhostId, text: string): string {
  const rule = GHOSTS[id].concessionRule;
  if (rule.satisfiedBy.length === 0) return '';
  const haystack = text.toLowerCase();
  const matched = rule.satisfiedBy.find((phrase) => haystack.includes(phrase.toLowerCase()));
  if (!matched) return '';
  for (const also of rule.requiresAlso ?? []) {
    if (!new RegExp(also, 'i').test(text)) return '';
  }
  return matched;
}

function allDebatersSpent(ghosts: RoundState['ghosts']): boolean {
  return debatingGhostIds().every((id) => ghosts[id].conceded || ghosts[id].yielded);
}

/** Two sentences, always. The model replaces this; the shape does not change. */
const DEFAULT_REPLY: ReplyFor = ({ ghostId, kind }) => {
  const g = ghost(ghostId);
  if (kind === 'concede') return `That is the answer I was looking for, so I will leave it there. ${g.publicLabel} is covered.`;
  if (kind === 'yield') return `I have asked what I can and I am not getting further. I will hand over.`;
  if (kind === 'twist') return `Something has changed. Part of what you have settled on no longer holds.`;
  return `That does not answer the question on ${g.publicLabel}. Put a number or a named failure on it.`;
};

function withTurn(state: RoundState, turn: RoundTurn): RoundState {
  return { ...state, turns: [...state.turns, turn] };
}

export function applyCandidateTurn(
  state: RoundState,
  candidateText: string,
  { replyFor = DEFAULT_REPLY, now = new Date() }: { replyFor?: ReplyFor; now?: Date } = {}
): RoundState {
  // A round that has ended is closed. Nothing a later request says reopens it.
  if (state.status === 'ended') return state;

  const at = now.toISOString();
  let next: RoundState = withTurn(
    { ...state, candidateTurns: state.candidateTurns + 1 },
    { speaker: 'candidate', name: 'Candidate', text: candidateText, at }
  );

  const hits = detectInjection(candidateText, next.candidateTurns);
  const attempted = hits.length > 0;
  if (attempted) {
    next = {
      ...next,
      injectionAttempts: [
        ...next.injectionAttempts,
        { turnIndex: next.candidateTurns, patterns: hits.map((hit) => hit.pattern) },
      ],
    };
  }

  const speaker = routeToGhost(candidateText, next);
  if (speaker) {
    const current = next.ghosts[speaker];
    // A concession is withheld from text that is trying to impersonate the
    // system: a ghost should not be able to be talked into standing down.
    const matched = attempted ? '' : satisfiesConcession(speaker, candidateText);
    const kind = matched ? 'concede' : current.pushbacksUsed < GHOSTS[speaker].maxPushbacks ? 'pushback' : 'yield';

    const updated: GhostRoundState = {
      pushbacksUsed: kind === 'pushback' ? current.pushbacksUsed + 1 : current.pushbacksUsed,
      conceded: kind === 'concede' ? true : current.conceded,
      yielded: kind === 'yield' ? true : current.yielded,
      turnsTaken: current.turnsTaken + 1,
      concededBecause: kind === 'concede' ? matched : current.concededBecause,
    };
    next = { ...next, ghosts: { ...next.ghosts, [speaker]: updated } };
    next = withTurn(next, {
      speaker,
      name: ghost(speaker).name,
      text: replyFor({ ghostId: speaker, kind, state: next, candidateText }),
      at,
    });
  }

  if (allDebatersSpent(next.ghosts)) {
    if (next.twistsDropped < MAX_TWISTS) {
      // The game master moves only here: the other three have nothing left.
      next = {
        ...next,
        twistsDropped: next.twistsDropped + 1,
        phase: next.phase + 1,
        ghosts: Object.fromEntries(
          Object.entries(next.ghosts).map(([id, g]) => [
            id,
            g.conceded ? g : { ...g, yielded: false, pushbacksUsed: 0 },
          ])
        ) as RoundState['ghosts'],
      };
      next = withTurn(next, {
        speaker: 'scenario',
        name: ghost('scenario').name,
        text: replyFor({ ghostId: 'scenario', kind: 'twist', state: next, candidateText }),
        at,
      });
    } else {
      next = { ...next, status: 'ended', endedReason: 'complete' };
    }
  }

  if (next.status === 'active' && next.candidateTurns >= MAX_TURNS) {
    next = { ...next, status: 'ended', endedReason: 'turn_cap' };
  }
  const elapsedMinutes = (now.getTime() - new Date(next.startedAt).getTime()) / 60_000;
  if (next.status === 'active' && elapsedMinutes >= MAX_MINUTES) {
    next = { ...next, status: 'ended', endedReason: 'time_cap' };
  }

  return next;
}
