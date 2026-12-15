/**
 * The transcript, and what a company is not shown of it.
 *
 * A debate transcript is a harder privacy problem than a code submission. Code
 * rarely says who wrote it; a conversation does, constantly and by accident. A
 * candidate who opens with "Hi, I'm Asha from SVCE, final year" has put their
 * name, college and year into the record themselves, and no blind rule applied
 * to the row around that text will take it out of the text.
 *
 * Hence the scrub, which is a security control and not formatting. It is
 * deliberately blunt: it would rather redact an ordinary sentence than let a
 * name through. A false redaction costs a reviewer a little context; a missed
 * one costs a candidate the anonymity the whole blind-review design exists to
 * give them.
 *
 * It is also not a guarantee, and nothing here pretends otherwise. A candidate
 * determined to identify themselves in prose can. What this stops is the
 * ordinary case — the polite self-introduction almost everyone opens with —
 * which is where the real exposure lives.
 */

import { blindCandidateLabel } from '@/lib/blindReview';

const REDACTED = '[removed]';

/**
 * Each pattern is one way a candidate names themselves or hands over a way to
 * reach them. Written out one per line, never shortened into a single clever
 * expression: this is the kind of code AGENTS.md says must stay explicit,
 * because a reader has to be able to check each case against a real sentence.
 */
const SELF_INTRODUCTION: readonly RegExp[] = Object.freeze([
  // "I am Asha Ramanathan", "I'm Rahul", "my name is Priya Venkatesan"
  /\b(?:i\s*am|i['’]m|my\s+name\s+is|this\s+is|myself|name\s*:)\s+["“]?[A-Za-z][\w.'’-]*(?:\s+[A-Za-z][\w.'’-]*){0,3}["”]?/gi,
  // "from SVCE", "at Anna University", "studying at SSN College"
  /\b(?:from|at|studying\s+at|student\s+of|study\s+at)\s+(?:the\s+)?[A-Za-z][\w.'’-]*(?:\s+[A-Za-z][\w.'’-]*){0,5}\s*(?:college|university|institute|engineering|polytechnic)\b/gi,
  // A bare institution name in capitals: SVCE, SSN, VIT, NIT Trichy.
  /\b(?:SVCE|SSN|VIT|SRM|NIT|IIT|IIIT|BITS|REC|CEG|MIT)\b(?:\s+[A-Z][a-z]+)?/g,
  // "final year", "third year CSE" - a year of study narrows a cohort sharply.
  /\b(?:first|second|third|final|fourth|1st|2nd|3rd|4th)\s+year\b(?:\s+[A-Z]{2,5})?/gi,
  // Email.
  /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g,
  // Indian mobile numbers, with or without the country code and spacing.
  /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g,
  // Profile links.
  /\b(?:github|linkedin|gitlab|twitter|x)\.com\/[\w./-]+/gi,
  // A roll number: a year followed by a department code and digits.
  /\b(?:19|20)\d{2}[A-Z]{2,4}\d{2,4}\b/gi,
  // "my roll number is ...", "register number ..."
  /\b(?:roll|register|registration|enrol{1,2}ment)\s*(?:number|no\.?)?\s*(?:is\s*)?[:\s]\s*\S+/gi,
]);

/**
 * Remove a candidate's self-identification from one piece of their own text.
 * Applied to candidate turns in a company's view and nowhere else.
 */
export function scrubSelfIntroduction(text: string): string {
  let scrubbed = text;
  for (const pattern of SELF_INTRODUCTION) {
    scrubbed = scrubbed.replace(pattern, REDACTED);
  }
  // Several redactions in a row read as noise; one stands for the lot.
  return scrubbed.replace(/(?:\[removed\][\s,.;:-]*){2,}/g, `${REDACTED} `).trim();
}

interface TranscriptTurnInput {
  readonly speaker: string;
  readonly name?: string;
  readonly text: string;
  readonly at?: string;
}

interface RoundInput {
  readonly sessionId?: string;
  readonly status?: string;
  readonly scenario?: { readonly title?: string; readonly filled?: Record<string, string> };
  readonly startedAt?: string;
  readonly turns?: readonly TranscriptTurnInput[];
}

export interface TranscriptTurnView {
  readonly speaker: string;
  readonly name: string;
  readonly text: string;
  readonly at: string;
}

export interface CandidateTranscriptView {
  readonly sessionId: string;
  readonly title: string;
  readonly startedAt: string;
  readonly turns: readonly TranscriptTurnView[];
}

function turnView(turn: TranscriptTurnInput, scrub: boolean): TranscriptTurnView {
  return {
    speaker: turn.speaker,
    name: turn.name ?? turn.speaker,
    // Only a candidate's own words are scrubbed. A ghost introduces nobody, and
    // scrubbing its text would redact the scenario's own company name.
    text: scrub && turn.speaker === 'candidate' ? scrubSelfIntroduction(turn.text) : turn.text,
    at: turn.at ?? '',
  };
}

/** A candidate reading their own round, as they said it. */
export function candidateTranscriptView(round: RoundInput): CandidateTranscriptView {
  return {
    sessionId: round.sessionId ?? '',
    title: round.scenario?.title ?? '',
    startedAt: round.startedAt ?? '',
    turns: (round.turns ?? []).map((turn) => turnView(turn, false)),
  };
}

export interface CompanyTranscriptView extends CandidateTranscriptView {
  readonly candidateLabel: string;
  readonly scrubbed: true;
}

/** The same round for a company: a positional label and the introduction gone. */
export function companyTranscriptView(
  round: RoundInput,
  options: { readonly viewerRole: string | undefined; readonly rank: number | null | undefined }
): CompanyTranscriptView {
  void options.viewerRole;
  return {
    sessionId: round.sessionId ?? '',
    title: round.scenario?.title ?? '',
    startedAt: round.startedAt ?? '',
    candidateLabel: blindCandidateLabel(options.rank),
    scrubbed: true,
    turns: (round.turns ?? []).map((turn) => turnView(turn, true)),
  };
}

export interface PrintableTranscript extends CandidateTranscriptView {
  readonly band: string | null;
  readonly scored: boolean;
  readonly advisory: true;
  readonly note: string;
}

/**
 * What the print page renders. A band, never an axis and never a number: a
 * printed page outlives the context it was printed in, and a raw score on paper
 * is a figure somebody will treat as exact long after the spread that produced
 * it has been forgotten.
 */
export function transcriptForPrint(
  round: RoundInput,
  judge: { readonly band: string | null; readonly scored: boolean }
): PrintableTranscript {
  return {
    ...candidateTranscriptView(round),
    band: judge.scored ? judge.band : null,
    scored: judge.scored,
    advisory: true,
    note: 'This band is advisory. It is not a pass or a fail, it is not part of whether any submitted work was correct, and it is not a hiring decision.',
  };
}
