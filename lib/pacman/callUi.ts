/**
 * What the call looks like at one moment, derived from the call state.
 *
 * Pure, so the cases that matter - a ghost cut off mid-sentence, a ghost
 * thinking while another speaks, a room not yet measured - are unit tests
 * instead of a browser trying to reproduce a race. The component below it only
 * renders what this returns.
 *
 * It is also an allowlist. A ghost tile carries an id, a public label and a
 * state; it never carries the ghost's brief or its concession rule, and a test
 * asserts that over the serialised view, so adding a field upstream cannot
 * quietly put a hidden brief on screen.
 */

import { speakingGhosts } from '@/lib/pacman/roles';
import type { CallState } from '@/lib/pacman/turnTaking';

export const GHOST_UI_STATES = Object.freeze(['idle', 'thinking', 'speaking', 'conceded'] as const);

export type GhostUiState = (typeof GHOST_UI_STATES)[number];

export interface GhostTile {
  readonly id: string;
  readonly label: string;
  readonly state: GhostUiState;
}

export interface CallViewOptions {
  readonly now: number;
  readonly startedAt: number;
  /** The ghost whose reply is being fetched, if any. */
  readonly pending: string | null;
  readonly conceded: readonly string[];
}

export interface CallView {
  readonly elapsed: string;
  readonly status: string;
  readonly ghosts: readonly GhostTile[];
  readonly canInterrupt: boolean;
  readonly showHeadphonesTip: boolean;
  readonly lastHeard: string;
  readonly lastHeardTruncated: boolean;
}

/** m:ss, and never NaN: a clock that reads NaN looks broken mid-call. */
export function formatElapsed(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const total = Math.floor(safe / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function callView(state: CallState, options: CallViewOptions): CallView {
  const conceded = new Set(options.conceded);
  const speaking = state.phase === 'ghost_speaking' ? state.speaker : null;

  const ghosts: GhostTile[] = speakingGhosts().map((ghost) => {
    // Speaking wins over everything: it is the one state the candidate can hear.
    if (ghost.id === speaking) return { id: ghost.id, label: ghost.publicLabel, state: 'speaking' };
    if (conceded.has(ghost.id)) return { id: ghost.id, label: ghost.publicLabel, state: 'conceded' };
    if (ghost.id === options.pending) return { id: ghost.id, label: ghost.publicLabel, state: 'thinking' };
    return { id: ghost.id, label: ghost.publicLabel, state: 'idle' };
  });

  const last = state.interrupted[state.interrupted.length - 1];

  return {
    elapsed: formatElapsed(options.now - options.startedAt),
    status: statusLine(state, ghosts),
    ghosts,
    // Offered only while a ghost is speaking - the fallback for a candidate
    // whose microphone is muted, or whose room is loud enough that talking over
    // the ghost does not register.
    canInterrupt: state.phase === 'ghost_speaking',
    // The room is measured once, at the start. Until it has been, headphones
    // are the difference between barge-in working and the ghost cutting itself
    // off, so the tip is worth the space it takes.
    showHeadphonesTip: !state.calibrated,
    lastHeard: last?.heard ?? '',
    lastHeardTruncated: Boolean(last?.truncated),
  };
}

function statusLine(state: CallState, ghosts: readonly GhostTile[]): string {
  if (state.phase === 'ghost_speaking') {
    const label = ghosts.find((ghost) => ghost.state === 'speaking')?.label ?? 'Someone';
    return `${label} is speaking.`;
  }
  if (state.phase === 'candidate_speaking') return 'Listening to you.';
  if (state.phase === 'waiting_for_candidate') return 'Your turn.';
  return 'Your turn. Start talking, or type.';
}
