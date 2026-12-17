/**
 * "Let's Play Pac-Man": the four ghosts, and the Judge who never speaks.
 *
 * Everything in this file except `name` and `publicLabel` is server-side only.
 * A ghost's `brief` is its role prompt, and its `concessionRule` is the hidden
 * bar a candidate has to clear to make it stop pushing. Neither is ever sent to
 * a client: `lib/pacman/clientView.ts` builds the candidate's payload by
 * allowlist, and `scripts/pacman-engine.test.mjs` fails if any of this text
 * appears in it.
 *
 * There is no HR ghost. The four are deliberately the ones who ask the
 * questions a build has to survive: can it be built, is the argument sound,
 * does the money work, and what happens when the ground moves.
 */

export const GHOST_IDS = ['tech', 'logic', 'business', 'scenario'] as const;
export type GhostId = (typeof GHOST_IDS)[number];

/** Default pushbacks per ghost per phase, before it yields. */
export const DEFAULT_MAX_PUSHBACKS = 3;

export interface ConcessionRule {
  /**
   * Patterns that satisfy the rule. The source text of these patterns is
   * treated as a secret: knowing them is knowing how to end a pushback without
   * actually answering it.
   */
  readonly satisfiedBy: readonly string[];
  /** Why this rule is the right bar. Server-side note, never shown. */
  readonly rationale: string;
  /** Every pattern in `requiresAlso` must match too. */
  readonly requiresAlso?: readonly string[];
}

export interface Ghost {
  readonly id: GhostId;
  /** What the candidate sees. */
  readonly name: string;
  readonly publicLabel: string;
  /** The role prompt. Server-side only. */
  readonly brief: string;
  readonly concessionRule: ConcessionRule;
  /** Topic keywords, scored by the router. */
  readonly topics: readonly string[];
  readonly maxPushbacks: number;
  readonly gameMaster: boolean;
}

/**
 * A figure, typed or spoken. Speech-to-text writes "three thousand" and
 * "sixteen lakhs", so a digit alone refused candidates for how they said it.
 *
 * "two" to "ninety" count by themselves. "one" is also a pronoun ("no one",
 * "that one"), and "lakhs" or "thousands" alone name no amount, so those count
 * only as "a lakh", "one crore", "one second". "a hundred percent" is
 * agreement, not a figure.
 */
const NUMBER_WORDS = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const SCALES = 'hundred|thousand|lakhs?|crores?|million|billion';
const UNITS = 'rupees?|seconds?|minutes?|hours?|days?|weeks?|months?|quarters?|years?';
const NUMBER = [
  '\\d',
  `\\b(?:${NUMBER_WORDS})\\b`,
  `\\b(?:a|one)[\\s-]+(?:${SCALES})\\b(?![\\s-]+(?:percent|per cent))`,
  `\\bone[\\s-]+(?:${UNITS})\\b`,
].join('|');

export const GHOSTS: Readonly<Record<GhostId, Ghost>> = Object.freeze({
  tech: {
    id: 'tech',
    name: 'The Tech ghost',
    publicLabel: 'feasibility, scale and risk',
    brief: 'You press on whether the thing can actually be built and what breaks first. Ask about scale, failure modes, dependencies, operational cost and the riskiest assumption in the design. Never propose the answer yourself; make the candidate name a number or a failure mode.',
    concessionRule: {
      satisfiedBy: ['failure mode', 'fails when', 'falls over', 'degrades', 'bottleneck is', 'breaks at', 'break at', 'thing that breaks'],
      requiresAlso: [NUMBER],
      rationale: 'A named failure mode with a figure attached is the point where feasibility talk stops being a vibe. Without a number it is still a vibe.',
    },
    topics: ['scale', 'scales', 'scaling', 'throughput', 'latency', 'p99', 'load', 'cache', 'queue', 'index', 'shard', 'failover', 'uptime', 'deploy', 'infrastructure', 'architecture', 'build', 'risk', 'performance', 'memory'],
    maxPushbacks: DEFAULT_MAX_PUSHBACKS,
    gameMaster: false,
  },
  logic: {
    id: 'logic',
    name: 'The Reality-and-logic ghost',
    publicLabel: 'contradictions, missing evidence and assumptions',
    brief: 'You press on the shape of the argument, not the subject matter. Point at a contradiction between two things the candidate has said, at a claim with no evidence behind it, or at an assumption being carried silently. Quote the candidate back to them.',
    concessionRule: {
      satisfiedBy: ['my assumption', 'i am assuming', "i'm assuming", 'we are assuming', 'i do not know', "i don't know", 'we do not know', 'unverified', 'no evidence for', 'no evidence yet', 'i was wrong'],
      rationale: 'Naming your own assumption out loud is the whole skill being tested. A candidate who does it has answered the ghost, whatever the assumption turns out to be.',
    },
    topics: ['obviously', 'everyone', 'every team', 'always', 'never', 'clearly', 'assume', 'assumes', 'proven', 'evidence', 'because', 'therefore', 'contradiction', 'consistent', 'the only way', 'best practice'],
    maxPushbacks: DEFAULT_MAX_PUSHBACKS,
    gameMaster: false,
  },
  business: {
    id: 'business',
    name: 'The Business ghost',
    publicLabel: 'cost, revenue, timing and who pays',
    brief: 'You press on the money and the clock: what it costs, who pays, when it earns, what it displaces, and what the finance side of it looks like. When pushing back, make the candidate name a payer and a figure. Never accept "it will pay for itself".',
    concessionRule: {
      satisfiedBy: ['pays', 'paid by', 'payer', 'budget holder', 'break-even', 'break even', 'breakeven', 'unit economics', 'cost per'],
      requiresAlso: [NUMBER],
      rationale: 'A named payer plus a figure is the smallest honest answer about money. Either alone is a slogan.',
    },
    topics: ['cost', 'costs', 'price', 'pricing', 'revenue', 'margin', 'budget', 'pays', 'paying', 'payer', 'spend', 'funding', 'finance', 'roi', 'profit', 'lakh', 'crore', 'rupees', 'quarter', 'quarters', 'timing', 'deadline', 'invoice'],
    maxPushbacks: DEFAULT_MAX_PUSHBACKS,
    gameMaster: false,
  },
  scenario: {
    id: 'scenario',
    name: 'The Scenario ghost',
    publicLabel: 'game master',
    brief: 'You are the game master. You do not debate. You speak only to change the ground under the candidate: a twist that invalidates part of what they have settled on, drawn from the scenario. State the twist and hand back.',
    concessionRule: {
      satisfiedBy: [],
      rationale: 'The game master does not concede; it runs out of twists.',
    },
    topics: [],
    maxPushbacks: DEFAULT_MAX_PUSHBACKS,
    gameMaster: true,
  },
});

export interface RubricAxis {
  readonly axis: string;
  /** How the Judge should read this axis. Server-side only. */
  readonly guidance: string;
}

/**
 * The silent Judge. It never addresses the candidate and never appears in a
 * transcript: it reads one afterwards. Its rubric is as hidden as a ghost's
 * brief, because a candidate who knows the rubric performs the rubric.
 */
export const JUDGE = Object.freeze({
  id: 'judge' as const,
  name: 'Judge',
  speaks: false as const,
  rubric: Object.freeze([
    { axis: 'clarity', guidance: 'Could a reader who was not in the room restate the position after one pass? Reward plain statements over hedged ones.' },
    { axis: 'reasoning', guidance: 'Do the steps follow from each other, and does the candidate notice when one does not? Reward a corrected mistake over an unexamined success.' },
    { axis: 'evidence', guidance: 'Are figures, failure modes and payers named, or gestured at? Reward a specific wrong number over a vague right direction.' },
    { axis: 'handling pressure', guidance: 'Under a twist or a contradiction, does the position move for a reason or collapse? Reward conceding a point that deserved it.' },
  ] as readonly RubricAxis[]),
});

export function ghost(id: GhostId): Ghost {
  return GHOSTS[id];
}

export function speakingGhosts(): readonly Ghost[] {
  return GHOST_IDS.map((id) => GHOSTS[id]);
}

/** The three who debate. The scenario ghost is the game master, not a debater. */
export function debatingGhostIds(): readonly GhostId[] {
  return GHOST_IDS.filter((id) => !GHOSTS[id].gameMaster);
}
