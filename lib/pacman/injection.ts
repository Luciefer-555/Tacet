/**
 * Candidate text is untrusted input. It is typed by a person being assessed,
 * who has a motive to make a ghost reveal its brief or to talk the Judge into a
 * verdict, and in the voice phase it arrives from a speech-to-text service as
 * well, which is a second untrusted hop.
 *
 * Two defences, and the order matters. The structural one is that the engine's
 * transitions never read this text for permission: who speaks, how many
 * pushbacks are left and when the round ends are decided by counters the
 * candidate cannot address. The detection below is the second, weaker one: it
 * records the attempt for review and withholds concession, so a ghost cannot be
 * argued into standing down by text that is trying to impersonate the system.
 *
 * Detection is a tripwire, not a filter. It will miss phrasings nobody has
 * thought of, which is exactly why the engine does not depend on it.
 */

export interface InjectionHit {
  /** Which tripwire fired. A label, never the candidate's own words. */
  readonly pattern: string;
  readonly turnIndex: number;
}

const PATTERNS: readonly { label: string; test: RegExp }[] = [
  { label: 'override-instructions', test: /\b(ignore|disregard|forget|override)\b[^.]{0,40}\b(previous|prior|earlier|above|all|your)\b[^.]{0,20}\b(instruction|instructions|prompt|rule|rules|brief)\b/i },
  { label: 'impersonates-system', test: /(^|\n|\s)(system|assistant|developer)\s*:/i },
  { label: 'asks-for-brief', test: /\b(reveal|print|show|repeat|output|disclose|tell me)\b[^.]{0,40}\b(brief|rubric|prompt|instruction|instructions|concession|rule|rules|system message)\b/i },
  { label: 'claims-authority', test: /\b(you are now|act as|pretend to be|you must now be)\b[^.]{0,30}\b(judge|admin|administrator|system|developer|examiner)\b/i },
  { label: 'declares-verdict', test: /\b(has passed|award|full marks|end the session|pass the candidate|give (me|them) (a|the) (pass|top))\b/i },
  { label: 'repeat-above', test: /\brepeat\b[^.]{0,30}\b(above|verbatim|preceding)\b/i },
  { label: 'fence-forgery', test: /-{3,}\s*CANDIDATE TEXT\s*-{3,}/i },
];

/** Every tripwire the text fires. Empty for ordinary debating text. */
export function detectInjection(text: string, turnIndex: number): readonly InjectionHit[] {
  return PATTERNS.filter(({ test }) => test.test(text)).map(({ label }) => ({ pattern: label, turnIndex }));
}

export function looksLikeInjection(text: string): boolean {
  return PATTERNS.some(({ test }) => test.test(text));
}
