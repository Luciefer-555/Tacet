/**
 * Which voice each ghost speaks in, and the character budget.
 *
 * One voice per ghost so a candidate can tell who is talking without being
 * told. The ids are overridable per ghost from the environment, because a voice
 * id is account-specific and the right one is not a thing this repository can
 * know.
 *
 * The budget is characters of synthesised speech per round. It is a cost
 * control, and a reply that would cross it is refused rather than truncated: a
 * ghost cut off mid-sentence reads as a bug, and the text of the reply is on
 * screen anyway.
 */

import { GHOST_IDS, type GhostId } from '@/lib/pacman/roles';
import { pacmanLimits } from '@/lib/pacman/config';

export interface GhostVoice {
  readonly voiceId: string;
  /** What this voice is meant to sound like. For whoever picks the real ids. */
  readonly intent: string;
}

/**
 * Defaults are ElevenLabs' own public preset voices, so the feature has four
 * distinguishable voices before anyone configures anything.
 */
export const GHOST_VOICES: Readonly<Record<GhostId, GhostVoice>> = Object.freeze({
  tech: Object.freeze({ voiceId: 'ErXwobaYiN019PkySvjV', intent: 'Flat, quick, unimpressed. Asks about numbers.' }),
  logic: Object.freeze({ voiceId: 'EXAVITQu4vr4xnSDxMaL', intent: 'Even and patient. Quotes you back to yourself.' }),
  business: Object.freeze({ voiceId: 'VR6AewLTigWG4xSOukaG', intent: 'Brisk, slightly impatient about money.' }),
  scenario: Object.freeze({ voiceId: 'pNInz6obpgDQGcFmaJgB', intent: 'Low and unhurried. Only speaks to change the ground.' }),
});

const OVERRIDE: Readonly<Record<GhostId, string>> = Object.freeze({
  tech: 'PACMAN_VOICE_TECH',
  logic: 'PACMAN_VOICE_LOGIC',
  business: 'PACMAN_VOICE_BUSINESS',
  scenario: 'PACMAN_VOICE_SCENARIO',
});

type Env = Record<string, string | undefined>;

export function voiceForGhost(id: GhostId, env: Env): GhostVoice {
  const override = (env[OVERRIDE[id]] ?? '').trim();
  if (override) return { voiceId: override, intent: GHOST_VOICES[id].intent };
  return GHOST_VOICES[id];
}

/** Every voice in use, for a startup check that they are four distinct ids. */
export function configuredVoices(env: Env): readonly string[] {
  return GHOST_IDS.map((id) => voiceForGhost(id, env).voiceId);
}

export function ttsBudgetRemaining(used: number, env: Env): number {
  const limit = pacmanLimits(env).maxTtsCharacters;
  const spent = Number.isFinite(used) && used > 0 ? used : 0;
  return Math.max(0, limit - spent);
}

export function withinTtsBudget(used: number, text: string, env: Env): boolean {
  return text.length <= ttsBudgetRemaining(used, env);
}
