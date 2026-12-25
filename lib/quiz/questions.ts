/**
 * Chooses which proven questions a student is asked: two about things they
 * explained, asked from another angle, and three about parts they left out.
 *
 * The answer to every question was settled in lib/quiz/evidence.ts before this
 * runs. Nothing here can add, change or guess an answer.
 */

import { createHash } from 'node:crypto';

import type { Candidate, Choice, Dropped, Evidence, QuestionKind } from './evidence';

export const MAX_QUIZ_QUESTIONS = 5;
const EXPLAINED_QUESTIONS = 2;
const MAX_CHOICES = 4;

/** Something the student said about their code, in a form the code can settle. */
export interface Claim {
  /** The student's own words. */
  quote: string;
  kind: 'type' | 'direction' | 'recursion' | 'sorting' | 'loops_over' | 'called' | 'nested_loops' | 'other';
  name: string | null;
  value: string | boolean | null;
}

export interface QuizQuestion {
  id: string;
  kind: QuestionKind;
  about: 'explained' | 'not_explained' | 'whole_program';
  names: string[];
  line: number | null;
  input: string | null;
  prompt: string;
  options: Array<{ id: string; text: string }>;
  /** The proven answer's option id. Never leaves the server before the student has answered. */
  key: string;
  proof: string;
  /** What the student had said about this, and the choices that would agree with it. */
  claim: { quote: string; agrees: string[] } | null;
}

export type StudentQuestion = Pick<QuizQuestion, 'id' | 'line' | 'input' | 'prompt' | 'options'>;

/** Exactly what the browser may have. Built field by field, so a new field is private until added here. */
export function studentQuestions(questions: QuizQuestion[]): StudentQuestion[] {
  return questions.map(({ id, line, input, prompt, options }) => ({
    id,
    line: line ?? null,
    input: input ?? null,
    prompt,
    options: options.map((option) => ({ id: option.id, text: option.text })),
  }));
}

const stem = (word: string) => word.toLowerCase().replace(/s$/, '');

/** Whether an explanation talks about this name from the code. */
export function mentions(explanation: string, name: string): boolean {
  if (name.length === 1) {
    // "a" and "I" are ordinary words, so a one-letter name counts only when it is marked as a name.
    return new RegExp(`[\`'"]${name}[\`'"]|\\b(?:variable|value|index|counter|parameter|argument|number) ${name}\\b|\\b${name}\\s*=`).test(explanation);
  }
  const words: string[] = explanation.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  if (words.includes(name)) return true;
  const parts = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').split(/[_\d]+/).filter(Boolean);
  if (parts.length < 2 || parts.some((part) => part.length < 3)) return false;
  const stems = new Set(words.map(stem));
  return parts.every((part) => stems.has(stem(part)));
}

const CLAIM_QUESTIONS: Partial<Record<Claim['kind'], QuestionKind[]>> = {
  type: ['value', 'returned'],
  direction: ['sequence'],
  recursion: ['callers'],
};

function claimFor(candidate: Candidate, claims: Claim[]): Claim | null {
  return claims.find((claim) => claim.name === candidate.subject && CLAIM_QUESTIONS[claim.kind]?.includes(candidate.kind)) ?? null;
}

function orderedBy<T>(seed: string, items: T[], key: (item: T) => string): T[] {
  const hash = (item: T) => createHash('sha256').update(`${seed}\u0000${key(item)}`).digest('hex');
  return items.map((item) => ({ item, at: hash(item) })).sort((a, b) => (a.at < b.at ? -1 : 1)).map(({ item }) => item);
}

/** The best next questions: ones that cover a new kind and a new name first. */
function pick(pool: Candidate[], count: number, chosen: Candidate[]): Candidate[] {
  const picked: Candidate[] = [];
  const cost = (candidate: Candidate) => {
    const before = [...chosen, ...picked];
    return candidate.rank
      + 10 * before.filter((entry) => entry.kind === candidate.kind).length
      + 10 * before.filter((entry) => entry.subject === candidate.subject).length;
  };
  const left = [...pool];
  while (picked.length < count && left.length > 0) {
    const best = left.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    left.splice(left.indexOf(best), 1);
    picked.push(best);
  }
  return picked;
}

function toQuestion(candidate: Candidate, index: number, seed: string, about: QuizQuestion['about'], claim: Claim | null): QuizQuestion {
  // The choice that matches what the student said goes in first, so they can repeat it or change their mind.
  const said = claim ? String(claim.value) : null;
  const wrong = [...candidate.wrong].sort((a, b) => Number(b.says === said && said !== null) - Number(a.says === said && said !== null));
  const real: Choice = { text: candidate.answer, says: candidate.answerSays };
  const id = `q${index + 1}`;
  const choices = orderedBy(`${seed}:${id}`, [real, ...wrong.slice(0, MAX_CHOICES - 1)], (choice) => choice.text)
    .map((choice, at) => ({ ...choice, id: 'abcd'[at], real: choice === real }));
  const agrees = said === null ? [] : choices.filter((choice) => choice.says === said).map((choice) => choice.id);
  // With no choice, or every choice, matching what was said, an answer shows nothing about consistency.
  const telling = agrees.length > 0 && agrees.length < choices.length;
  return {
    id, kind: candidate.kind, about, names: candidate.names, line: candidate.line, input: candidate.input, prompt: candidate.prompt,
    options: choices.map((choice) => ({ id: choice.id, text: choice.text })),
    key: choices.find((choice) => choice.real)?.id ?? '',
    proof: candidate.proof,
    claim: claim && telling ? { quote: claim.quote, agrees } : null,
  };
}

/** What the company is told when fewer than five were asked, or null when five were. */
export function fewerQuestionsNotice(asked: number): string | null {
  if (asked >= MAX_QUIZ_QUESTIONS) return null;
  const why = 'could not be proven by running the code, or their answers could have been copied from the input or the code';
  if (asked === 0) return `No question could be asked. The questions ${why}.`;
  return `Only ${asked} of the usual ${MAX_QUIZ_QUESTIONS} questions could be asked. The others ${why}.`;
}

/**
 * Up to five proven questions for this explanation. When one group is short the
 * rest come from what else was proven; when fewer than five were proven, fewer
 * are asked.
 */
export function chooseQuestions({ evidence, explanation, claims, seed }: {
  evidence: Evidence;
  explanation: string;
  claims: Claim[];
  seed: string;
}): { questions: QuizQuestion[]; dropped: Dropped[] } {
  const claimed = new Set(claims.map((claim) => claim.name).filter(Boolean));
  const aboutOf = (candidate: Candidate): QuizQuestion['about'] => (candidate.names.length === 0
    ? 'whole_program'
    : candidate.names.some((name) => claimed.has(name) || mentions(explanation, name)) ? 'explained' : 'not_explained');
  const pools = { explained: [] as Candidate[], not_explained: [] as Candidate[], whole_program: [] as Candidate[] };
  for (const candidate of evidence.candidates) {
    const claim = claimFor(candidate, claims);
    if (candidate.onlyIfClaimed && !claim) continue;
    pools[aboutOf(candidate)].push(claim ? { ...candidate, rank: candidate.rank - 100 } : candidate);
  }

  const chosen = pick(pools.explained, EXPLAINED_QUESTIONS, []);
  chosen.push(...pick(pools.not_explained, MAX_QUIZ_QUESTIONS - chosen.length, chosen));
  for (const pool of [pools.whole_program, pools.explained]) {
    chosen.push(...pick(pool.filter((entry) => !chosen.includes(entry)), MAX_QUIZ_QUESTIONS - chosen.length, chosen));
  }
  const order = { explained: 0, not_explained: 1, whole_program: 2 };
  chosen.sort((a, b) => order[aboutOf(a)] - order[aboutOf(b)]);
  return {
    questions: chosen.map((candidate, index) => toQuestion(candidate, index, seed, aboutOf(candidate), claimFor(candidate, claims))),
    dropped: evidence.dropped,
  };
}
