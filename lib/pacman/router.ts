/**
 * Who speaks next. The router is a pure function of the candidate's text and
 * the round state: no model call decides the turn order, so nothing a candidate
 * writes can hand the floor to a ghost that has already conceded, or keep one
 * talking past its cap.
 *
 * Only the triggered ghost speaks. The scenario ghost is never routed to — it
 * is the game master and speaks only when the engine drops a twist.
 */

import { GHOSTS, debatingGhostIds, type GhostId } from '@/lib/pacman/roles';

export type TopicScores = Record<GhostId, number>;

function normalise(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

/**
 * How strongly the text belongs to each ghost's subject. Exposed so a routing
 * decision can be explained to a reviewer afterwards, which a hidden heuristic
 * could not be.
 */
export function topicScores(text: string): TopicScores {
  const haystack = normalise(text);
  const scores = { tech: 0, logic: 0, business: 0, scenario: 0 } as TopicScores;
  for (const id of debatingGhostIds()) {
    for (const topic of GHOSTS[id].topics) {
      if (haystack.includes(` ${topic.toLowerCase()} `)) scores[id] += 1;
    }
  }
  return scores;
}

interface RoutableState {
  readonly ghosts: Readonly<Record<GhostId, { readonly conceded: boolean; readonly yielded: boolean; readonly turnsTaken: number }>>;
}

function eligible(state: RoutableState): readonly GhostId[] {
  return debatingGhostIds().filter((id) => !state.ghosts[id].conceded && !state.ghosts[id].yielded);
}

/**
 * The ghost that answers this turn, or null when the three debaters are spent
 * and it is the game master's move.
 */
export function routeToGhost(text: string, state: RoutableState): GhostId | null {
  const open = eligible(state);
  if (open.length === 0) return null;

  const scores = topicScores(text);
  const best = Math.max(...open.map((id) => scores[id]));

  // With no topic hit at all, the floor goes to whoever has spoken least, so a
  // candidate who says nothing specific still faces all three rather than one.
  const contenders = best === 0 ? open : open.filter((id) => scores[id] === best);
  return [...contenders].sort((a, b) => {
    const byTurns = state.ghosts[a].turnsTaken - state.ghosts[b].turnsTaken;
    if (byTurns !== 0) return byTurns;
    return debatingGhostIds().indexOf(a) - debatingGhostIds().indexOf(b);
  })[0];
}
