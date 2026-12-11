/**
 * The flag, the kill switch and the limits.
 *
 * Off by default, everywhere. `PACMAN_ENABLED` has to be set deliberately, and
 * `PACMAN_KILL_SWITCH` overrides it, so a round in progress can be stopped from
 * the environment without a deploy.
 *
 * About the NIM share. The ranking service holds the real token bucket, in
 * `ranking-service/nim_transport.py`, and it is per process: the app's own NIM
 * calls run in Node and cannot share that bucket in memory. So this is a
 * reservation by convention, not a shared limiter — the app caps itself at
 * `PACMAN_NIM_PER_MINUTE` (default 10) out of the documented 40 a minute, and
 * refuses a configured value at or above the whole budget, which is the case
 * that would starve ranking. A real shared limiter would mean routing these
 * calls through the ranking service; that is a bigger change and is not what
 * this phase does.
 *
 * Nothing here reads a key's value. A configuration check names the variable
 * and stops.
 */

/** The documented free-tier ceiling for the whole account. */
/**
 * Output budgets for this feature's model calls.
 *
 * The configured NIM model is a reasoning model, and `max_tokens` caps its
 * hidden reasoning together with the content it returns. Measured against the
 * live endpoint on 2026-12-10: a ghost reply spent about 300 reasoning tokens
 * before its two sentences, and the Judge about 1,700 before its JSON. At the
 * shared 512-token budget both returned `finish_reason: "length"` and an empty
 * string, so every Pac-Man model call failed while the whole test suite passed
 * against a fake that answers immediately. These are set above the measured
 * cost with room to spare, and a test holds the floor.
 */
export const GHOST_REPLY_MAX_TOKENS = 1536;
export const JUDGE_MAX_TOKENS = 4096;

/**
 * How long the Judge is given. A reply of 1,300 to 1,700 reasoning tokens does
 * not reliably arrive inside the shared 20-second timeout: one call in three
 * aborted during the first live calibration, which is what made that run lose
 * its best transcript. The Judge runs out of band, with nobody waiting on a
 * screen, so it can afford to wait. A ghost reply keeps the shared timeout on
 * purpose: a candidate mid-answer is better served by a quick, honest "try
 * that again" than by a minute of nothing.
 */
export const JUDGE_TIMEOUT_MS = 90_000;

export const NIM_TOTAL_PER_MINUTE = 40;
export const DEFAULT_NIM_SHARE = 10;

type Env = Record<string, string | undefined>;

function flag(value: string | undefined): boolean {
  const normalised = (value ?? '').trim().toLowerCase();
  return normalised === 'true' || normalised === '1';
}

export function pacmanKilled(env: Env): boolean {
  return flag(env.PACMAN_KILL_SWITCH);
}

export function pacmanEnabled(env: Env): boolean {
  if (pacmanKilled(env)) return false;
  return flag(env.PACMAN_ENABLED);
}

function positive(env: Env, name: string, fallback: number, ceiling = Number.MAX_SAFE_INTEGER): number {
  const raw = (env[name] ?? '').trim();
  if (raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) return fallback;
  if (parsed >= ceiling) return fallback;
  return parsed;
}

export interface PacmanLimits {
  /** Model calls a minute this feature may take, out of NIM_TOTAL_PER_MINUTE. */
  readonly nimPerMinute: number;
  readonly maxTurns: number;
  readonly maxMinutes: number;
  readonly maxTtsCharacters: number;
  /** Model calls a day across every candidate, the outer stop. */
  readonly dailyModelCalls: number;
}

export function pacmanLimits(env: Env): PacmanLimits {
  return {
    nimPerMinute: positive(env, 'PACMAN_NIM_PER_MINUTE', DEFAULT_NIM_SHARE, NIM_TOTAL_PER_MINUTE),
    maxTurns: positive(env, 'PACMAN_MAX_TURNS', 24),
    maxMinutes: positive(env, 'PACMAN_MAX_MINUTES', 20),
    maxTtsCharacters: positive(env, 'PACMAN_MAX_TTS_CHARACTERS', 6000),
    dailyModelCalls: positive(env, 'PACMAN_DAILY_MODEL_CALLS', 2000),
  };
}

/**
 * Voice needs both ElevenLabs keys and the Gnani pair to be present. Missing
 * any one of them leaves voice off and text working, which is the whole point
 * of keeping the phases apart.
 */
export const VOICE_VARIABLES = Object.freeze([
  'ELEVENLABS_API_KEY_1',
  'ELEVENLABS_API_KEY_2',
  // One credential, sent as the `x-api-key-id` header. Gnani's own examples
  // name the variable GNANI_API_KEY, so this keeps their name.
  'GNANI_API_KEY',
] as const);

export function voiceEnabled(env: Env): boolean {
  if (!pacmanEnabled(env)) return false;
  return VOICE_VARIABLES.every((name) => (env[name] ?? '').trim().length > 0);
}

/**
 * Which required variables are missing, by name. The names only: a startup
 * check that printed a value would put a key in a log.
 */
export function missingVoiceVariables(env: Env): readonly string[] {
  return VOICE_VARIABLES.filter((name) => (env[name] ?? '').trim().length === 0);
}
