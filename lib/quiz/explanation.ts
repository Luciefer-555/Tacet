/**
 * What the company is told about a student's explanation.
 *
 * The explanation is untrusted text. Statements about the code are found in it,
 * by fixed rules here and optionally by the existing ranking agent
 * (lib/quiz/reader.ts), and each one is then settled by what the code really
 * did. The rating is worked out here from those results. No model picks it, and
 * nothing in this file reaches a score, a band or a rank.
 */

import { detectInjection } from '@/lib/pacman/injection';
import type { ProbeFacts } from './probe';
import { mentions, type Claim, type QuizQuestion } from './questions';

export const EXPLANATION_RATINGS = ['excellent', 'good', 'fair', 'weak', 'none'] as const;
export type ExplanationRating = (typeof EXPLANATION_RATINGS)[number];

export const EXPLANATION_MIN_CHARS = 40;
export const EXPLANATION_MAX_CHARS = 4_000;
const MAX_CLAIMS = 20;

export interface ClaimCheck {
  quote: string;
  /** `partly`: something in the sentence held, and the rest of it was not checked. */
  result: 'true' | 'false' | 'partly' | 'not_checked';
  how: string;
}

export interface Rating {
  /** Null when nothing in the explanation could be settled by running the code. */
  level: ExplanationRating | null;
  reasons: string[];
}

/** The tripwires an explanation fires. Labels only. */
export function explanationInjection(explanation: string): string[] {
  return detectInjection(explanation, 0).map(({ pattern }) => pattern);
}

const spaced = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** Words a quote must contain before it can be taken to say this. */
const SAYS: Partial<Record<Claim['kind'], RegExp>> = {
  recursion: /\bitself\b|\brecurs/i,
  sorting: /\bsort/i,
  loops_over: /\b(?:loop|iterat|each|every|through|over|walk)/i,
  called: /\bcall/i,
  nested_loops: /\b(?:nested|inside|double|two loops)/i,
};
const DIRECTIONS: Record<string, RegExp> = {
  increases: /\b(?:up|increas|grow|add|count)/i,
  decreases: /\b(?:down|decreas|shrink|subtract|reduc)/i,
};
const NEGATED = /\b(?:not|never|no|without)\b|n't\b/i;

/** Whether the quote itself names the thing and says this about it. */
function states({ quote, kind, name, value }: Claim): boolean {
  if (kind === 'other') return true;
  if (name !== null && !mentions(quote, name)) return false;
  if (NEGATED.test(quote) !== (value === false)) return false;
  if (kind === 'type') return (quote.toLowerCase().match(/[a-z]+/g) ?? []).some((word) => KINDS[word] === value);
  if (kind === 'direction') return DIRECTIONS[String(value)]?.test(quote) ?? false;
  return SAYS[kind]?.test(quote) ?? false;
}

/**
 * Only claims in the student's own words. A quote the student never wrote is
 * dropped. A real quote that does not state what the agent read into it stays
 * as a statement nobody checked, so it earns nothing and costs nothing.
 */
export function groundedClaims(claims: Claim[], explanation: string): Claim[] {
  const written = spaced(explanation);
  return claims.filter((claim) => spaced(claim.quote).length > 0 && written.includes(spaced(claim.quote))).slice(0, MAX_CLAIMS)
    .map((claim) => (states(claim) ? claim : { quote: claim.quote, kind: 'other', name: null, value: null }));
}

// ---------------------------------------------------------------- finding statements

const KINDS: Record<string, string> = {
  list: 'list', array: 'list', dictionary: 'dictionary', dict: 'dictionary', map: 'dictionary', hashmap: 'dictionary',
  set: 'set', tuple: 'tuple', string: 'text', text: 'text', number: 'number', integer: 'number', int: 'number', float: 'number',
  boolean: 'true or false', bool: 'true or false',
};
const escaped = (name: string) => name.replace(/[$]/g, '\\$&');

/** Statements in fixed, plain forms. It misses most ways of saying things, and never guesses. */
export function findClaims(explanation: string, facts: ProbeFacts[]): Claim[] {
  const known = new Set(facts.flatMap((fact) => [
    ...fact.variables.map((entry) => entry.name), ...fact.parameters.map((entry) => entry.name), ...fact.functions.map((entry) => entry.name),
  ]));
  const functions = new Set(facts.flatMap((fact) => fact.functions.map((entry) => entry.name)));
  const claims: Claim[] = [];
  const add = (claim: Claim) => {
    if (!claims.some((entry) => entry.kind === claim.kind && entry.name === claim.name && entry.value === claim.value)) claims.push(claim);
  };
  const kinds = Object.keys(KINDS).join('|');
  for (const sentence of explanation.split(/(?<=[.!?;])\s+|\n+/)) {
    const quote = sentence.trim().replace(/[.!?;]+$/, '');
    if (!quote) continue;
    const find = (pattern: string) => new RegExp(pattern, 'i').test(quote);
    for (const name of known) {
      if (!new RegExp(`(?<![A-Za-z0-9_])${escaped(name)}(?![A-Za-z0-9_])`).test(quote)) continue;
      const subject = `(?<![A-Za-z0-9_])[\`'"]?${escaped(name)}[\`'"]?`;
      const kind = new RegExp(`${subject}\\s+(?:is|stays|becomes|${functions.has(name) ? 'returns|gives back' : 'holds'})\\s+(?:a|an|the)\\s+(?:python\\s+|empty\\s+|new\\s+|sorted\\s+)?(${kinds})\\b`, 'i').exec(quote);
      if (kind) add({ quote, kind: 'type', name, value: KINDS[kind[1].toLowerCase()] });
      if (find(`${subject}\\s+(?:goes|counts|moves)\\s+up\\b|${subject}\\s+(?:increases|grows)\\b`)) add({ quote, kind: 'direction', name, value: 'increases' });
      if (find(`${subject}\\s+(?:goes|counts|moves)\\s+down\\b|${subject}\\s+(?:decreases|shrinks)\\b`)) add({ quote, kind: 'direction', name, value: 'decreases' });
      if (find(`\\b(?:loops?|goes|go|iterates?|walks?)\\s+(?:over|through)\\s+(?:each |every |all |the )*[\`'"]?${escaped(name)}\\b`)) add({ quote, kind: 'loops_over', name, value: true });
      if (functions.has(name)) {
        if (find(`${subject}\\s+(?:does not|doesn't|never)\\s+calls?\\s+itself\\b|${subject}\\s+is\\s+not\\s+recursive\\b`)) add({ quote, kind: 'recursion', name, value: false });
        else if (find(`${subject}\\s+(?:then\\s+)?calls\\s+itself\\b|${subject}\\s+is\\s+recursive\\b`)) add({ quote, kind: 'recursion', name, value: true });
      }
    }
  }
  return claims.slice(0, MAX_CLAIMS);
}

// ---------------------------------------------------------------- settling statements

type Verdict = [ClaimCheck['result'], string];
const unknown = (why: string): Verdict => ['not_checked', why];
const settle = (holds: boolean, how: string): Verdict => [holds ? 'true' : 'false', how];

function check(claim: Claim, facts: ProbeFacts[]): Verdict {
  if (claim.kind === 'other') return unknown('No run of the code can settle this statement.');
  if (facts.length === 0) return unknown('The code could not be followed while it ran.');
  const { name, value } = claim;
  const functions = facts.flatMap((fact) => fact.functions.filter((entry) => entry.name === name));

  if (claim.kind === 'type') {
    const variables = facts.flatMap((fact) => fact.variables.filter((entry) => entry.name === name).map((entry) => entry.holds));
    const given = facts.flatMap((fact) => fact.parameters.filter((entry) => entry.name === name).map((entry) => entry.holds));
    const seen = [...variables, ...given, ...functions.map((entry) => entry.returned?.type ?? null)].filter((kind): kind is string => kind !== null);
    if (seen.length === 0) return unknown(`The run did not show what kind of value \`${name}\` is.`);
    const all = [...new Set(seen)];
    if (all.length > 1 && all.includes(String(value))) return unknown(`\`${name}\` held more than one kind of value: ${all.join(', ')}.`);
    return settle(all.includes(String(value)), `Ran the code: \`${name}\` ${functions.length ? 'returned' : 'held'} ${all.join(' or ')}.`);
  }
  if (claim.kind === 'direction') {
    const ways = facts.flatMap((fact) => fact.variables.filter((entry) => entry.name === name).map((entry) => entry.direction))
      .filter((way): way is NonNullable<typeof way> => way !== null && way !== 'stays the same');
    if (ways.length === 0) return unknown(`\`${name}\` did not change as a number in the runs made.`);
    return settle(ways.every((way) => way === value), `Ran the code: \`${name}\` ${[...new Set(ways)].join(' or ')}.`);
  }
  if (claim.kind === 'recursion') {
    if (functions.length === 0) return unknown(`\`${name}\` is not a function that was followed.`);
    if (functions.some((entry) => entry.callsItself)) return settle(value === true, `Ran the code: \`${name}\` called itself.`);
    if (functions.some((entry) => entry.mentionsItself)) return unknown(`\`${name}\` contains a call to itself that these runs did not reach.`);
    return settle(value === false, `Read the code with Python's parser: \`${name}\` has no call to itself.`);
  }
  if (claim.kind === 'called') {
    if (functions.length === 0) return unknown(`\`${name}\` is not a function that was followed.`);
    const called = functions.some((entry) => entry.calls > 0);
    return settle(called === (value !== false), `Ran the code: \`${name}\` was ${called ? '' : 'not '}called.`);
  }
  if (claim.kind === 'loops_over') {
    const loops = facts.some((fact) => fact.loops.some((loop) => name !== null && loop.names.includes(name)));
    return loops ? settle(value !== false, `Read the code with Python's parser: a loop uses \`${name}\`.`) : unknown(`No \`for\` or \`while\` loop names \`${name}\`.`);
  }
  if (claim.kind === 'nested_loops') {
    const nested = facts.some((fact) => fact.nestedLoops);
    return settle(nested === (value !== false), `Read the code with Python's parser: it has ${nested ? 'a loop inside a loop' : 'no loop inside another loop'}.`);
  }
  // Sorting by hand is still sorting, so only seeing Python's own sort settles this.
  if (facts.some((fact) => fact.sorts)) return settle(value !== false, 'Ran the code: it sorted a list.');
  return unknown('The runs did not use Python\'s own sort.');
}

export function checkClaims(claims: Claim[], facts: ProbeFacts[]): ClaimCheck[] {
  return claims.map((claim) => {
    const [result, how] = check(claim, facts);
    return { quote: claim.quote, result, how };
  });
}

// ---------------------------------------------------------------- whole sentences

/** Words that add nothing a run would have to show. */
const FILLER = new Set('a an the it its i we this that these those then and also so first next finally now here there my our your code program script function method variable is are be will do does'.split(' '));

/** The words each check really settles, besides the name it is about. */
const SETTLES: Record<Claim['kind'], string> = {
  type: 'holds hold stays becomes returns return gives give back python',
  direction: 'goes go counts count moves',
  recursion: 'calls call itself recursive recursion recurses',
  called: 'calls call called',
  sorting: 'sort sorts sorted sorting list',
  loops_over: 'loop loops looping goes go going iterate iterates walk walks over through each every all',
  nested_loops: 'nested loop loops inside double two has another one for while',
  other: '',
};
const WAYS: Record<string, string> = { increases: 'up increases increase grows grow', decreases: 'down decreases decrease shrinks shrink' };

const wordsOf = (text: string) => text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}_]+(?:'\p{L}+)?/gu) ?? [];

/** A semicolon or a wrapped line does not end a sentence, so half of one cannot pass alone. */
const sentencesOf = (text: string) => text.split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e|vs)\.)\s+|\n\s*\n|\n(?=\s*(?:[-*•]|\d+[.)])\s)/)
  .map((sentence) => sentence.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')).filter((sentence) => sentence.trim());

function settledWords({ kind, name, value }: Claim): string[] {
  const words = SETTLES[kind].split(' ');
  if (name !== null) words.push(...wordsOf(name), ...wordsOf(name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ')));
  if (kind === 'type') words.push(...Object.keys(KINDS).filter((word) => KINDS[word] === value));
  if (kind === 'direction') words.push(...(WAYS[String(value)] ?? '').split(' '));
  if (value === false) words.push('not', 'never', 'no', "doesn't", "isn't");
  return words;
}

/**
 * Each statement settled by the run, then held to its whole sentence: one is
 * shown as true only when every word of the sentence it sits in was settled by a
 * true check. Anything more, or a false statement beside it, and it is only
 * partly checked. This errs towards "partly": it never guesses what the rest means.
 */
export function checkExplanation(explanation: string, claims: Claim[], facts: ProbeFacts[]): ClaimCheck[] {
  const checks = checkClaims(claims, facts);
  const sentences = sentencesOf(explanation);
  const holding = checks.map((check) => sentences.filter((sentence) => spaced(sentence).includes(spaced(check.quote))));
  const whole = (sentence: string): boolean => {
    const here = checks.map((_, index) => index).filter((index) => holding[index].includes(sentence));
    if (here.some((index) => checks[index].result === 'false')) return false;
    const settled = new Set(here.filter((index) => checks[index].result === 'true').flatMap((index) => settledWords(claims[index])));
    return wordsOf(sentence).every((word) => FILLER.has(word) || settled.has(word));
  };
  return checks.map((check, index): ClaimCheck => {
    if (check.result !== 'true' || (holding[index].length > 0 && holding[index].every(whole))) return check;
    return { ...check, result: 'partly', how: `${check.how} Only part of this sentence was checked.` };
  });
}

// ---------------------------------------------------------------- the advisory rating

/** The functions and variables of the program, which an end-to-end explanation should mention. */
function coverage(explanation: string, facts: ProbeFacts[]): { mentioned: number; parts: number } {
  const names = [...new Set(facts.flatMap((fact) => [...fact.functions.map((entry) => entry.name), ...fact.variables.map((entry) => entry.name)]))];
  return { mentioned: names.filter((name) => mentions(explanation, name)).length, parts: names.length };
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function rateExplanation({ explanation, checks, facts, read }: {
  explanation: string;
  checks: ClaimCheck[];
  facts: ProbeFacts[];
  /** Whether the ranking agent read the text, could not be reached, or was not given it. */
  read: 'read' | 'unavailable' | 'withheld';
}): Rating {
  if (!explanation.trim()) return { level: 'none', reasons: ['The student gave no explanation. This is not counted against them.'] };

  const right = checks.filter((entry) => entry.result === 'true').length;
  const wrong = checks.filter((entry) => entry.result === 'false').length;
  // Neither right nor wrong, so it can lift nothing.
  const partly = checks.filter((entry) => entry.result === 'partly').length;
  const open = checks.length - right - wrong - partly;
  const { mentioned, parts } = coverage(explanation, facts);
  const share = parts === 0 ? 0 : mentioned / parts;

  const reasons = [`${count(right + wrong, 'statement was', 'statements were')} checked against the code: ${right} true, ${wrong} false.`];
  if (partly > 0) reasons.push(`${count(partly, 'statement was', 'statements were')} only partly checked, so ${partly === 1 ? 'it does' : 'they do'} not count towards the rating.`);
  if (open > 0) reasons.push(`${count(open, 'statement', 'statements')} could not be checked by running the code.`);
  if (parts > 0) reasons.push(`It names ${mentioned} of the ${parts} functions and variables in the code.`);
  if (read === 'unavailable') reasons.push('The AI reader was not available, so only statements in simple forms were found.');
  if (read === 'withheld') reasons.push('The text was not given to the AI reader because it looks like it addresses the grader.');

  if (right + wrong === 0) {
    if (read === 'read' && open === 0 && partly === 0 && facts.length > 0) {
      return { level: 'weak', reasons: ['It makes no statement about what the code does.', ...reasons] };
    }
    const why = partly > 0 ? 'no statement in it was checked in full' : 'nothing in it could be checked';
    return { level: null, reasons: [`Not rated: ${why}. Please read it yourself.`, ...reasons] };
  }
  const level: ExplanationRating = right >= 4 && wrong === 0 && share >= 0.5 ? 'excellent'
    : right >= 2 && right >= wrong * 4 && share >= 0.25 ? 'good'
      : right > wrong ? 'fair' : 'weak';
  return { level, reasons };
}

// ---------------------------------------------------------------- saying one thing, answering another

export interface ConsistencyFlag {
  questionId: string;
  said: string;
  answered: string;
}

/** Where the student explained one thing and then chose an answer that goes against it. */
export function consistencyFlags(questions: QuizQuestion[], answers: Array<{ questionId: string; optionId: string }>): ConsistencyFlag[] {
  const chosen = new Map(answers.map((answer) => [answer.questionId, answer.optionId]));
  return questions.flatMap((question) => {
    const optionId = chosen.get(question.id);
    const option = question.options.find((entry) => entry.id === optionId);
    if (!question.claim || !option || question.claim.agrees.includes(option.id)) return [];
    return [{ questionId: question.id, said: question.claim.quote, answered: option.text }];
  });
}
