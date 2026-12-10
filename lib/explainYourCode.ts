/**
 * Explain-your-code (spec 3).
 *
 * Two or three questions drawn from the student's own program: the loop they
 * wrote, the data structure they chose, the library call they reached for. A
 * question quotes their own code, so it cannot be prepared in advance and
 * cannot be answered by somebody who did not write the program.
 *
 * The questions are derived, not generated. That is deliberate: a question
 * from a template keyed on a real feature of the code is reproducible, can be
 * tested, holds no prompt-injection surface, and needs no API key to be
 * available during the pilot. See D-40.
 *
 * Pure: no database, no network, no execution.
 */

export const EXPLAIN_MIN_QUESTIONS = 2;
export const EXPLAIN_MAX_QUESTIONS = 3;
export const EXPLAIN_ANSWER_MIN_CHARS = 40;
export const EXPLAIN_ANSWER_MAX_CHARS = 2000;

/** How much of an answer may be a copy of the question before it counts as none of it. */
const PARROT_RATIO = 0.6;

export type FeatureKind =
  | 'loop'
  | 'recursion'
  | 'condition'
  | 'dictionary'
  | 'list'
  | 'library_call'
  | 'early_return'
  | 'accumulator';

export interface CodeFeature {
  kind: FeatureKind;
  /** 1-based line of the student's own code. */
  line: number;
  /** The text from their code the question quotes back. */
  evidence: string;
}

export interface ExplainQuestion {
  id: string;
  prompt: string;
  line: number;
  /**
   * Groups of words an explanation of this feature would touch. Within a group
   * the words are alternatives; a group is either touched or it is not. Graded
   * material, so never sent to the student.
   */
  expectedTerms: string[][];
}

/** Comments and string contents dropped, so a feature is really in the code. */
function codeLines(code: string): string[] {
  return String(code ?? '')
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
        .replace(/#.*$/, '')
        .replace(/\/\/.*$/, ''),
    );
}

const LIBRARY_CALLS = [
  'sorted', 'sort', 'reverse', 'max', 'min', 'sum', 'map', 'filter', 'reduce', 'zip',
  'enumerate', 'join', 'split', 'bisect', 'deque', 'Counter', 'defaultdict', 'heapq',
  'Arrays', 'Collections', 'stream', 'HashMap', 'HashSet', 'StringBuilder',
];

/**
 * What the student actually wrote, in the order the lines appear. Each feature
 * is reported once, by its first occurrence, because a question about the third
 * `for` of the same shape adds nothing.
 */
export function codeFeatures(code: string, _language: string): CodeFeature[] {
  const lines = codeLines(code);
  const found: CodeFeature[] = [];
  const seen = new Set<FeatureKind>();

  const functionNames = new Set<string>();
  for (const line of lines) {
    const declaration = line.match(/\b(?:def|fn|function)\s+([A-Za-z_][A-Za-z_0-9]*)/);
    if (declaration) functionNames.add(declaration[1]);
  }

  const add = (kind: FeatureKind, index: number, evidence: string) => {
    if (seen.has(kind)) return;
    const text = evidence.trim();
    if (!text) return;
    seen.add(kind);
    found.push({ kind, line: index + 1, evidence: text });
  };

  for (const [index, line] of lines.entries()) {
    // Recursion before any other call: a function calling itself is the thing
    // worth asking about, not that it makes a call.
    for (const name of functionNames) {
      if (new RegExp(`\\b${name}\\s*\\(`).test(line) && !new RegExp(`\\b(?:def|fn|function)\\s+${name}\\b`).test(line)) {
        const enclosing = lines.slice(0, index + 1).reverse().find((candidate) =>
          new RegExp(`\\b(?:def|fn|function)\\s+${name}\\b`).test(candidate),
        );
        if (enclosing) add('recursion', index, line);
      }
    }

    if (/\b(?:for|while)\b/.test(line)) add('loop', index, line);
    if (/\b(?:if|elif|else if)\b/.test(line)) add('condition', index, line);
    if (/\b(?:return|break|continue)\b/.test(line) && /\b(?:if|elif)\b/.test(lines[index - 1] ?? '')) {
      add('early_return', index, line);
    }
    if (/=\s*\{\s*\}|\bdict\(|\bHashMap|\bdefaultdict|\bCounter\(/.test(line)) add('dictionary', index, line);
    if (/=\s*\[\s*\]|\blist\(|\bArrayList|\bVec::new/.test(line)) add('list', index, line);
    if (/(?:\+=|-=|\*=)/.test(line)) add('accumulator', index, line);

    for (const call of LIBRARY_CALLS) {
      if (new RegExp(`\\b${call}\\s*\\(`).test(line)) {
        add('library_call', index, line);
        break;
      }
    }
  }

  // The ones most worth explaining first, so a short program still gets the
  // questions that carry the most signal.
  const order: FeatureKind[] = [
    'recursion', 'library_call', 'dictionary', 'loop', 'accumulator', 'early_return', 'list', 'condition',
  ];
  return found.sort((left, right) => order.indexOf(left.kind) - order.indexOf(right.kind));
}

/** Longest identifier on the line, which is usually the thing the line is about. */
function subjectOf(evidence: string): string {
  const names = evidence.match(/[A-Za-z_][A-Za-z_0-9]*/g) ?? [];
  return names.sort((left, right) => right.length - left.length)[0] ?? 'this';
}

function questionFor(feature: CodeFeature): ExplainQuestion {
  const quote = feature.evidence.length > 120 ? `${feature.evidence.slice(0, 117)}...` : feature.evidence;
  const subject = subjectOf(feature.evidence);
  const at = `Line ${feature.line} of your solution reads \`${quote}\`.`;

  switch (feature.kind) {
    case 'recursion':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} It calls itself. What makes it stop, and what happens to that case if the input is empty?`,
        line: feature.line,
        expectedTerms: [['base case', 'stop', 'terminate', 'end'], ['empty', 'none', 'null', 'zero'], ['recurs', 'calls itself', 'itself']],
      };
    case 'library_call':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} Why did you reach for that call instead of writing the step yourself, and what does it cost on a large input?`,
        line: feature.line,
        expectedTerms: [[subject.toLowerCase(), 'built-in', 'library'], ['cost', 'time', 'complexity', 'o(', 'slow', 'fast']],
      };
    case 'dictionary':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} What does \`${subject}\` hold, and what would break if you used a list instead?`,
        line: feature.line,
        expectedTerms: [[subject.toLowerCase(), 'key', 'map', 'dictionary'], ['lookup', 'find', 'search', 'slow', 'duplicate', 'repeat']],
      };
    case 'loop':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} What does one pass of that loop change, and how do you know it ends?`,
        line: feature.line,
        expectedTerms: [['each', 'every', 'iterat', 'pass', 'loop'], ['end', 'stop', 'last', 'length', 'until', 'finish']],
      };
    case 'accumulator':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} What is \`${subject}\` worth before the loop starts, and what does it mean when the loop finishes?`,
        line: feature.line,
        expectedTerms: [[subject.toLowerCase(), 'total', 'sum', 'count', 'start', 'initial'], ['after', 'finish', 'end', 'result', 'answer']],
      };
    case 'early_return':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} Which inputs leave the function there, and what would happen if that line were removed?`,
        line: feature.line,
        expectedTerms: [['input', 'case', 'when', 'if'], ['remove', 'without', 'would', 'wrong', 'crash', 'continue']],
      };
    case 'list':
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} What goes into \`${subject}\`, and in what order does it come out?`,
        line: feature.line,
        expectedTerms: [[subject.toLowerCase(), 'append', 'add', 'push', 'element', 'item'], ['order', 'index', 'first', 'last', 'sequence']],
      };
    default:
      return {
        id: `${feature.kind}-${feature.line}`,
        prompt: `${at} What decides which branch is taken, and which input takes the other one?`,
        line: feature.line,
        expectedTerms: [['condition', 'true', 'false', 'branch', 'if'], ['input', 'case', 'otherwise', 'else']],
      };
  }
}

/**
 * Two or three questions about this program, or none when there is nothing
 * worth asking. None is the honest answer for a one-liner: filler questions
 * would make a student look evasive for having written a short solution.
 */
export function buildQuestions(code: string, language: string): ExplainQuestion[] {
  const features = codeFeatures(code, language);
  if (features.length < EXPLAIN_MIN_QUESTIONS) return [];
  return features.slice(0, EXPLAIN_MAX_QUESTIONS).map(questionFor);
}

/** The questions as a student may see them: no grading terms. */
export function studentSafeQuestions(questions: ExplainQuestion[]): Array<{ id: string; prompt: string; line: number }> {
  return (questions ?? []).map((question) => ({ id: question.id, prompt: question.prompt, line: question.line }));
}

function words(text: string): string[] {
  return String(text ?? '').toLowerCase().match(/[a-z_]+|o\(|[0-9]+/g) ?? [];
}

/** How much of the answer is the question copied back. */
function parrotRatio(question: ExplainQuestion, answer: string): number {
  const promptWords = new Set(words(question.prompt));
  const answerWords = words(answer);
  if (answerWords.length === 0) return 1;
  const copied = answerWords.filter((word) => promptWords.has(word)).length;
  return copied / answerWords.length;
}

/**
 * 0 to 100 for one answer: the share of the expected term groups it touches.
 *
 * A weak signal on purpose, and never the whole picture — the answers are
 * stored and shown to the reviewer, who reads them. What it does catch is the
 * answer that explains nothing: too short, or the question copied back, both of
 * which score 0 whatever words they contain.
 */
export function scoreAnswer(question: ExplainQuestion, answer: string): number {
  const text = String(answer ?? '').trim();
  if (text.length < EXPLAIN_ANSWER_MIN_CHARS) return 0;
  if (parrotRatio(question, text) >= PARROT_RATIO) return 0;

  const groups = question.expectedTerms ?? [];
  if (groups.length === 0) return 0;
  const lower = text.toLowerCase();
  const touched = groups.filter((group) => group.some((term) => lower.includes(term.toLowerCase()))).length;
  return Math.round((touched / groups.length) * 100);
}

export interface ExplainAnswer {
  questionId: string;
  answer: string;
}

export interface ExplainResult {
  score: number;
  perQuestion: Array<{ questionId: string; score: number }>;
}

/**
 * The session's score: the mean across every question that was asked. A
 * question left unanswered scores 0 rather than being dropped, so skipping the
 * hard one is not a way to a high score. An answer to a question that was never
 * asked is ignored.
 */
export function scoreSession(questions: ExplainQuestion[], answers: ExplainAnswer[]): ExplainResult {
  const byId = new Map<string, string>();
  for (const entry of answers ?? []) byId.set(String(entry.questionId), String(entry.answer ?? ''));

  const perQuestion = (questions ?? []).map((question) => ({
    questionId: question.id,
    score: scoreAnswer(question, byId.get(question.id) ?? ''),
  }));

  const score = perQuestion.length
    ? Math.round(perQuestion.reduce((total, entry) => total + entry.score, 0) / perQuestion.length)
    : 0;
  return { score, perQuestion };
}
