/**
 * Runs the student's submitted code and turns what it did into questions whose
 * answers are proven.
 *
 * Nothing here asks a model anything. A question exists only if its answer was
 * read from a run of this student's own code, came out the same in separate
 * runs, and, for the values seen from inside, if following the run did not
 * change what the program printed. Everything else is dropped with a reason.
 */

import { randomUUID } from 'node:crypto';

import { buildJavaHarness } from '@/lib/function-grading/java-harness-template';
import type { RunResult, RunTestsRequest } from '@/lib/runner/index';
import { changedInputs, MAX_CHANGED_INPUTS, wrongOutputs } from './changes';
import { buildProbeProgram, readProbeResult, type ObservedValue, type ProbeFacts, type ProbeResult } from './probe';

export type QuestionKind = 'value' | 'sequence' | 'returned' | 'loop' | 'branch' | 'calls' | 'callers' | 'output';

export interface Choice {
  text: string;
  /** What picking this says about the code, for the consistency check. */
  says?: string;
}

/** A question whose answer has been proven. Not yet chosen, and never sent as it is. */
export interface Candidate {
  kind: QuestionKind;
  subject: string;
  /** The names in the code this is about. Empty for the program as a whole. */
  names: string[];
  line: number | null;
  input: string | null;
  prompt: string;
  answer: string;
  answerSays?: string;
  wrong: Choice[];
  proof: string;
  /** Lower is asked first. */
  rank: number;
  /** Too plain to ask unless the student said something about it. */
  onlyIfClaimed?: boolean;
}

export interface Dropped {
  about: string;
  reason: string;
}

export interface Evidence {
  candidates: Candidate[];
  dropped: Dropped[];
  /** Checked facts, one per example input that could be followed. */
  facts: ProbeFacts[];
}

export interface QuizCase {
  /** What the student is shown: the input text, or the method call. */
  shown: string;
  /** A small change of a visible example, so its output is not in the statement. */
  changed: boolean;
  program: { code: string; stdin: string };
}

interface QuizProblem {
  gradingMode?: string | null;
  testCases?: Array<{ input?: string; hidden?: boolean }> | null;
  functionTestCases?: Array<{ inputs?: unknown; hidden?: boolean }> | null;
  functionName?: string | null;
  parameters?: Array<{ name: string; type: string }> | null;
  returnType?: string | null;
}

const MAX_VISIBLE_CASES = 2;
const MAX_SHOWN_INPUT_CHARS = 1_500;
const MAX_ANSWER_CHARS = 200;
const MAX_ANSWER_LINES = 6;
/** The runner takes 64 KB of code; the rest is the room the probe itself needs. */
const MAX_PROBE_BYTES = 64 * 1024;
const MIN_WRONG_CHOICES = 2;
const MAX_WRONG_CHOICES = 3;

/** The runs a quiz on this problem is drawn from. `problem` is this student's own variant of it. */
export function quizCases(problem: QuizProblem, code: string): QuizCase[] {
  if (problem.gradingMode === 'function_signature') return methodCases(problem, code);
  const all = problem.testCases ?? [];
  const visible = all.filter((testCase) => !testCase.hidden).map((testCase) => testCase.input ?? '').slice(0, MAX_VISIBLE_CASES);
  const hidden = all.filter((testCase) => testCase.hidden).map((testCase) => testCase.input ?? '');
  const changed = visible.length ? changedInputs(visible[0], [...hidden, ...visible]) : [];
  return [
    ...visible.map((input) => ({ shown: input, changed: false, program: { code, stdin: input } })),
    ...changed.map((input) => ({ shown: input, changed: true, program: { code, stdin: input } })),
  ];
}

function methodCases(problem: QuizProblem, code: string): QuizCase[] {
  const all = problem.functionTestCases ?? [];
  const texts = (hidden: boolean) => all.filter((testCase) => Boolean(testCase.hidden) === hidden).map((testCase) => JSON.stringify(testCase.inputs ?? {}));
  const visible = texts(false).slice(0, MAX_VISIBLE_CASES);
  const changed = visible.length ? changedInputs(visible[0], [...texts(true), ...visible]) : [];
  const build = (text: string, isChanged: boolean): QuizCase | null => {
    try {
      const inputs = JSON.parse(text) as Record<string, unknown>;
      const parameters = problem.parameters ?? [];
      return {
        shown: `${problem.functionName}(${parameters.map(({ name }) => `${name} = ${JSON.stringify(inputs[name])}`).join(', ')})`,
        changed: isChanged,
        program: {
          code: buildJavaHarness({
            functionName: problem.functionName ?? '', parameters, returnType: problem.returnType ?? '',
            studentCode: code, testCaseInputsJson: text,
          }),
          stdin: '',
        },
      };
    } catch {
      return null; // a change that is no longer valid data, or a type the harness does not know
    }
  };
  return [...visible.map((text) => build(text, false)), ...changed.map((text) => build(text, true))]
    .filter((entry): entry is QuizCase => entry !== null);
}

/** A map written in the code, or a package that hands one back (url.Values, http.Header and the like). */
const GO_MAP = /\bmap\[|\bmaps\.|\bsync\.Map\b|"(?:mime|reflect|net\/(?:http|url|mail|textproto))"/;

export const COPYABLE = 'the answer can be copied from the input or the code';

/** Comments first, so that nothing inside one counts; then text literals, numbers and the three constants. */
const PYTHON_TOKENS = /#[^\n]*|"""([\s\S]*?)"""|'''([\s\S]*?)'''|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|((?<![\w.])-?\d+(?:\.\d+)?(?![\w.])|\b(?:True|False|None)\b)/g;
const OTHER_TOKENS = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|((?<![\w.])-?\d+(?:\.\d+)?(?![\w.])|\b(?:true|false|null)\b)/g;

/** What the code has written in it: each single value, and the text with its comments taken out. */
export interface Written { values: Set<string>; text: string }

/** Spacing, commas, quote style and outer brackets do not stop a value being read off a line. */
const flat = (text: string) => text.replace(/"/g, "'").replace(/\s*:\s*/g, ':').replace(/[\s,]+/g, ' ').trim();

export function codeConstants(code: string, language: string): Written {
  const tokens = language === 'python' ? PYTHON_TOKENS : OTHER_TOKENS;
  const values = new Set<string>();
  for (const match of code.matchAll(tokens)) {
    const value = match.slice(1).find((group) => group !== undefined);
    if (value !== undefined) values.add(value.trim());
  }
  // A comment is the only token that begins with the marker it is matched by.
  const comment = language === 'python' ? /^#/ : /^\/[/*]/;
  return { values, text: flat(code.replace(tokens, (token) => (comment.test(token) ? ' ' : token))) };
}

const unwrapped = (text: string) => text.replace(/^\[([\s\S]*)\]$|^\(([\s\S]*)\)$/, '$1$2').replace(/^(['"])([^'"]*)\1$/, '$2').trim();

/** Whether the whole answer sits, as written, in the input shown or in the code. */
export function copyable(answer: string, input: string, written: Written): boolean {
  const value = unwrapped(answer.trim());
  if (!value) return false;
  if (written.values.has(value)) return true;
  const escaped = flat(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = new RegExp(`(?<![\\w.-])${escaped}(?![\\w.])`);
  // Only several values together are looked for in the code's text: one alone has to be a constant.
  return whole.test(flat(input)) || (value.includes(',') && whole.test(written.text));
}

const cleanRun = (result: RunResult) => !result.compileError && !result.timedOut && !result.outputLimited && result.exitCode === 0;

/**
 * Run everything once, in one sandbox: each case twice as submitted and, for
 * Python, each visible example twice under the probe. Throws RunnerError when
 * the runner itself fails, so the caller can answer 503 and store nothing.
 */
export async function gatherEvidence({ language, code, cases, run }: {
  language: string;
  code: string;
  cases: QuizCase[];
  run: (request: RunTestsRequest) => Promise<RunResult[]>;
}): Promise<Evidence> {
  const evidence: Evidence = { candidates: [], dropped: [], facts: [] };
  if (cases.length === 0) {
    evidence.dropped.push({ about: 'every question', reason: 'the challenge has no visible example to run' });
    return evidence;
  }

  // One takes sets in sorted order and the other in reverse, so nothing can agree by luck.
  const nonces = [randomUUID(), randomUUID()];
  const probes = nonces.map((nonce, turn) => buildProbeProgram(code, nonce, { reverse: turn === 1 }));
  const canFollow = language === 'python' && Buffer.byteLength(probes[0]) <= MAX_PROBE_BYTES;
  const followed = canFollow ? cases.filter((entry) => !entry.changed) : [];
  const programs = [
    ...cases.flatMap((entry) => [entry.program, entry.program]),
    ...followed.flatMap((entry) => probes.map((probe) => ({ code: probe, stdin: entry.program.stdin }))),
  ];
  const results = await run({ language, programs });

  const constants = codeConstants(code, language);
  const add = (candidate: Candidate) => {
    // Asking it would show only that the student can copy.
    if (candidate.kind !== 'callers' && copyable(candidate.answer, candidate.input ?? '', constants)) {
      return drop(aboutCandidate(candidate), COPYABLE, candidate.kind, candidate.subject);
    }
    const known = evidence.candidates.some((entry) => entry.kind === candidate.kind && entry.subject === candidate.subject);
    if (!known) evidence.candidates.push(candidate);
  };
  const drops = new Map<string, Dropped & { kind?: QuestionKind; subject?: string }>();
  const drop = (about: string, reason: string, kind?: QuestionKind, subject?: string) => {
    if (!drops.has(about)) drops.set(about, { about, reason, kind, subject });
  };

  const plain = cases.map((_, index) => [results[index * 2], results[index * 2 + 1]]);
  // Go walks a map in a new order on each run, often the same twice in a row, so two
  // runs that agree do not prove what the program prints.
  if (language === 'go' && GO_MAP.test(code)) drop('what the program prints on changed input', 'the program uses a map, which Go reads in a different order from run to run');
  else outputQuestions(cases, plain, constants, add, drop);

  if (language === 'python' && !canFollow) drop('the values inside the program', 'the program is too large to follow');
  followed.forEach((entry, index) => {
    const at = cases.length * 2 + index * 2;
    const [first, second] = nonces.map((nonce, turn) => readProbeResult(results[at + turn], nonce));
    const about = `the values inside the program on example ${index + 1}`;
    const [plainFirst, plainSecond] = plain[cases.indexOf(entry)];
    const reason = whyNotTrusted(first, second, plainFirst, plainSecond);
    if (reason) return drop(about, reason);
    if (entry.shown.length > MAX_SHOWN_INPUT_CHARS) return drop(about, 'the example input is too long to show');
    const facts = agreeing(first as ProbeFacts, second as ProbeFacts, drop);
    evidence.facts.push(facts);
    insideQuestions(facts, entry.shown, code, add, drop);
  });

  // Something proven on one example is not reported as dropped because of another.
  for (const { about, reason, kind, subject } of drops.values()) {
    if (kind && evidence.candidates.some((entry) => entry.kind === kind && entry.subject === subject)) continue;
    evidence.dropped.push({ about, reason });
  }
  return evidence;
}

type Add = (candidate: Candidate) => void;
type Drop = (about: string, reason: string, kind?: QuestionKind, subject?: string) => void;

const UNSTABLE = 'it was not the same in two runs of the same code';

/** What a candidate is called in the list of questions that were not asked. */
function aboutCandidate({ kind, subject }: Candidate): string {
  if (kind === 'value') return `the value of \`${subject}\``;
  if (kind === 'sequence') return `the values given to \`${subject}\``;
  if (kind === 'returned') return `what \`${subject}\` returns`;
  if (kind === 'calls') return `how often \`${subject}\` runs`;
  return kind === 'loop' ? `the loop on ${subject}` : `the condition on ${subject}`;
}

function outputQuestions(cases: QuizCase[], plain: RunResult[][], constants: Written, add: Add, drop: Drop): void {
  const known = cases.flatMap((entry, index) => (entry.changed ? [] : [plain[index][0].stdout.trimEnd()]));
  let number = 0;
  let failure: string | null = null;
  cases.forEach((entry, index) => {
    if (!entry.changed || number >= MAX_CHANGED_INPUTS) return;
    const [first, second] = plain[index];
    const output = first.stdout.trimEnd();
    const wrong = wrongOutputs(output);
    const reason = whyNotAsked(first, second, entry.shown, wrong.length) ?? (copyable(output, entry.shown, constants) ? COPYABLE : null);
    // This change did not suit the program; the next one is tried in its place.
    if (reason) { failure ??= reason; return; }
    number += 1;
    add({
      kind: 'output', subject: `output ${number}`, names: [], line: null, input: entry.shown,
      prompt: 'What does your program give for this input?',
      answer: output, wrong: wrong.map((text) => ({ text })),
      proof: 'Ran the submitted program on this input twice; both runs printed this.',
      rank: known.includes(output) ? 1 : 0,
    });
  });
  if (failure && number < MAX_CHANGED_INPUTS) drop(`what the program prints on changed input ${number + 1}`, failure);
}

/** Why two runs on a changed input cannot be asked about, or null when they can. */
function whyNotAsked(first: RunResult, second: RunResult, shown: string, wrongChoices: number): string | null {
  const output = first.stdout.trimEnd();
  if (!cleanRun(first) || !cleanRun(second)) return 'the program does not finish cleanly on this input';
  if (output !== second.stdout.trimEnd()) return UNSTABLE;
  if (!output) return 'the program prints nothing on this input';
  if (output.length > MAX_ANSWER_CHARS || output.split('\n').length > MAX_ANSWER_LINES) return 'the output is too long to choose from';
  if (shown.length > MAX_SHOWN_INPUT_CHARS) return 'the input is too long to show';
  return wrongChoices < MIN_WRONG_CHOICES ? 'there are not enough different wrong answers' : null;
}

function whyNotTrusted(first: ProbeResult, second: ProbeResult, plainFirst: RunResult, plainSecond: RunResult): string | null {
  if (!cleanRun(plainFirst) || !cleanRun(plainSecond)) return 'the program does not finish cleanly on this example';
  for (const probe of [first, second]) if (!probe.ok) return `the run ${probe.reason}`;
  const printed = [plainFirst.stdout, plainSecond.stdout, (first as ProbeFacts).stdout, (second as ProbeFacts).stdout].map((text) => text.trimEnd());
  return printed.every((text) => text === printed[0]) ? null : `what it prints: ${UNSTABLE}`;
}

/** Only what both followed runs saw alike. */
function agreeing(first: ProbeFacts, second: ProbeFacts, drop: Drop): ProbeFacts {
  const keep = <T>(a: T[], b: T[], about: (entry: T) => [string, QuestionKind, string]) => a.filter((entry, index) => {
    if (JSON.stringify(entry) === JSON.stringify(b[index])) return true;
    const [text, kind, subject] = about(entry);
    drop(text, UNSTABLE, kind, subject);
    return false;
  });
  return {
    ...first,
    sorts: first.sorts && second.sorts,
    functions: keep(first.functions, second.functions, (entry) => [`what \`${entry.name}\` returns`, 'returned', entry.name]),
    loops: keep(first.loops, second.loops, (entry) => [`the loop on line ${entry.line}`, 'loop', `line ${entry.line}`]),
    branches: keep(first.branches, second.branches, (entry) => [`the condition on line ${entry.line}`, 'branch', `line ${entry.line}`]),
    // `_` and `_name` mark a value the program does not use, so nobody is asked about them.
    variables: keep(first.variables, second.variables, (entry) => [`the value of \`${entry.name}\``, 'value', entry.name])
      .filter((entry) => !entry.name.startsWith('_')),
  };
}

const SAME_TWICE = 'Followed the submitted program on this input twice, with Python\'s own parser and the same output as an unfollowed run';

function insideQuestions(facts: ProbeFacts, input: string, code: string, add: Add, drop: Drop): void {
  const lines = code.split(/\r\n|\r|\n/);
  const base = { input };

  const valueChoices = (value: ObservedValue): Choice[] => value.wrong.map(({ text, type }) => ({ text, says: type }));

  for (const variable of facts.variables) {
    const { name, scope, final, values } = variable;
    if (variable.assigned === 0) continue; // this run never reached it
    const names = [name];
    const about = `the value of \`${name}\``;
    const header = /^\s*(async\s+)?for\b/.test(lines[variable.line - 1] ?? '');
    const when = scope ? `When the first call to \`${scope}\` finishes` : 'When the program finishes';
    if (!final) drop(about, variable.holds ? 'its value is too long to choose from' : 'its value cannot be shown exactly', 'value', name);
    else if (final.wrong.length < MIN_WRONG_CHOICES) drop(about, 'there are not enough different wrong answers', 'value', name);
    else if (!variable.writtenOut || final.text.startsWith('{') || final.text.startsWith('[')) {
      add({
        ...base, kind: 'value', subject: name, names, line: variable.line,
        prompt: `Your program is run on this input. ${when}, what does \`${name}\` hold?`,
        answer: final.text, answerSays: final.type, wrong: valueChoices(final),
        proof: `${SAME_TWICE}, and read \`${name}\` at that point.`, rank: header ? 6 : 0,
      });
    }
    const other = values.length >= 3 ? wrongSequences(values) : [];
    if (other.length >= MIN_WRONG_CHOICES) {
      add({
        ...base, kind: 'sequence', subject: name, names, line: variable.line,
        prompt: `Your program is run on this input. ${scope ? `In the first call to \`${scope}\`, what` : 'What'} are the first ${values.length} values given to \`${name}\`, in order?`,
        answer: values.join(', '), answerSays: directionOf(values), wrong: other.map((entry) => ({ text: entry.join(', '), says: directionOf(entry) })),
        proof: `${SAME_TWICE}, and wrote down every value \`${name}\` was given.`, rank: header ? 6 : 1,
      });
    }
  }

  for (const entry of facts.functions) {
    if (entry.calls === 0) continue;
    const names = [entry.name];
    if (!entry.returned) drop(`what \`${entry.name}\` returns`, 'it returns nothing, or a value that cannot be shown exactly', 'returned', entry.name);
    else if (entry.returned.wrong.length < MIN_WRONG_CHOICES) drop(`what \`${entry.name}\` returns`, 'there are not enough different wrong answers', 'returned', entry.name);
    else {
      add({
        ...base, kind: 'returned', subject: entry.name, names, line: entry.line,
        prompt: `Your program is run on this input. What does the first call to \`${entry.name}\`${entry.firstCall ? `, \`${entry.firstCall}\`,` : ''} return?`,
        answer: entry.returned.text, answerSays: entry.returned.type, wrong: valueChoices(entry.returned),
        proof: `${SAME_TWICE}, and read what that call returned.`, rank: 1,
      });
    }
    if (entry.calls > 1) {
      add({
        ...base, kind: 'calls', subject: entry.name, names, line: entry.line,
        prompt: `Your program is run on this input. How many times does the body of \`${entry.name}\` run?`,
        answer: String(entry.calls), wrong: wrongCounts(entry.calls),
        proof: `${SAME_TWICE}, and counted the calls.`, rank: 3,
      });
    }
    if (entry.callers.includes('other')) drop(`where the calls to \`${entry.name}\` come from`, 'a call came from outside the submitted code', 'callers', entry.name);
    else {
      const choices: Choice[] = [
        { text: `Only from outside \`${entry.name}\``, says: 'false' },
        { text: `From outside \`${entry.name}\` and from inside \`${entry.name}\` itself`, says: 'true' },
        { text: `\`${entry.name}\` is never called` },
      ];
      const real = choices[entry.callsItself ? 1 : 0];
      add({
        ...base, kind: 'callers', subject: entry.name, names, line: entry.line,
        prompt: `Your program is run on this input. Where do the calls to \`${entry.name}\` come from?`,
        answer: real.text, answerSays: real.says, wrong: choices.filter((choice) => choice !== real),
        proof: `${SAME_TWICE}, and noted the caller of every call.`, rank: 2, onlyIfClaimed: !entry.callsItself,
      });
    }
  }

  for (const loop of facts.loops) {
    add({
      ...base, kind: 'loop', subject: `line ${loop.line}`, names: loop.names, line: loop.line,
      prompt: `Your program is run on this input. How many times in total does the body of the loop on line ${loop.line} run?`,
      answer: String(loop.count), wrong: wrongCounts(loop.count),
      proof: `${SAME_TWICE}, and counted each pass through the loop.`, rank: loop.count > 0 ? 1 : 8,
    });
  }
  for (const branch of facts.branches) {
    if (branch.checked < 2) continue;
    add({
      ...base, kind: 'branch', subject: `line ${branch.line}`, names: branch.names, line: branch.line,
      prompt: `Your program is run on this input. The condition on line ${branch.line} is checked ${branch.checked} times. How many of those times is it true?`,
      answer: String(branch.taken), wrong: wrongCounts(branch.taken, branch.checked),
      proof: `${SAME_TWICE}, and counted each time it was true.`, rank: 2,
    });
  }
}

function wrongCounts(count: number, most = Infinity): Choice[] {
  return [...new Set([count + 1, count - 1, count * 2, count + 2, count - 2, 0, count + 3])]
    .filter((value) => value !== count && value >= 0 && value <= most)
    .slice(0, MAX_WRONG_CHOICES)
    .map((value) => ({ text: String(value) }));
}

function directionOf(values: string[]): string {
  const numbers = values.map(Number);
  const steps = numbers.slice(1).map((value, index) => value - numbers[index]);
  const up = steps.some((step) => step > 0);
  const down = steps.some((step) => step < 0);
  return up && down ? 'goes up and down' : up ? 'increases' : down ? 'decreases' : 'stays the same';
}

function wrongSequences(values: string[]): string[][] {
  const numbers = values.map(Number);
  const whole = numbers.every(Number.isSafeInteger);
  const others = [
    [...values].reverse(),
    values.map(() => values[0]),
    ...(whole ? [numbers.map((value) => String(value + 1)), numbers.map((value) => String(value * 2))] : []),
    [...values.slice(0, -2), values.at(-1) as string, values.at(-2) as string],
  ];
  const seen = new Set([values.join()]);
  return others.filter((entry) => !seen.has(entry.join()) && Boolean(seen.add(entry.join()))).slice(0, MAX_WRONG_CHOICES);
}
