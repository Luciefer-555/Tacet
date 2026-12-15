/**
 * What a candidate is allowed to see.
 *
 * Built by allowlist, not by deleting secrets from the state. The difference
 * matters: a field added to `RoundState` next month is excluded from this
 * payload until someone adds it here on purpose, whereas a denylist would ship
 * it the day it was written. A test asserts exactly that.
 */

import type { RoundState } from '@/lib/pacman/engine';

export interface CandidateTurnView {
  readonly speaker: string;
  readonly name: string;
  readonly text: string;
  readonly at: string;
}

export interface CandidateRoundView {
  readonly sessionId: string;
  readonly status: 'active' | 'ended';
  readonly ended: boolean;
  readonly scenario: { readonly title: string; readonly filled: Readonly<Record<string, string>> };
  readonly turns: readonly CandidateTurnView[];
}

export function candidateRoundView(state: RoundState): CandidateRoundView {
  return {
    sessionId: state.sessionId,
    status: state.status,
    ended: state.status === 'ended',
    scenario: { title: state.scenario.title, filled: { ...state.scenario.filled } },
    turns: state.turns.map((turn) => ({
      speaker: turn.speaker,
      name: turn.name,
      text: turn.text,
      at: turn.at,
    })),
  };
}
