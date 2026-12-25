/**
 * Small, fixed changes to real inputs and real outputs.
 *
 * A changed input gives the student a run they have not seen; their own code
 * then decides the answer. A changed output is a wrong choice: it is checked to
 * differ from what the program really printed.
 *
 * This works on data (what a program reads and prints), never on source code.
 */

const NUMBER = /(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])/g;

const same = (a: string, b: string) => a.trimEnd() === b.trimEnd();

function distinct(values: Array<string | null>, not: string[], most: number): string[] {
  const kept: string[] = [];
  for (const value of values) {
    if (value === null || kept.length >= most) continue;
    if ([...not, ...kept].some((other) => same(other, value))) continue;
    kept.push(value);
  }
  return kept;
}

const isNumber = (word: string) => /^-?\d+(?:\.\d+)?$/.test(word);
/** A line as words and numbers. Lines that differ in this are not interchangeable input. */
const shapeOf = (line: string) => line.split(/\s+/).filter(Boolean).map((word) => (isNumber(word) ? '#' : 'a')).join(' ');

/** One more in the last place shown: 7 to 8, 3.50 to 3.51, -2 to -1. */
function nudge(number: string, by: 1 | -1): string {
  const decimals = number.split('.')[1]?.length ?? 0;
  if (decimals === 0) return (BigInt(number) + BigInt(by)).toString();
  return (Number(number) + by * 10 ** -decimals).toFixed(Math.min(decimals, 20));
}

function replaceNumber(text: string, which: 'first' | 'last', by: 1 | -1): string | null {
  const found = [...text.matchAll(NUMBER)];
  const match = which === 'first' ? found[0] : found.at(-1);
  if (!match || match.index === undefined) return null;
  // A count or a size that was never negative is not made so.
  if (by === -1 && !match[0].startsWith('-') && Number(nudge(match[0], by)) < 0) return null;
  return text.slice(0, match.index) + nudge(match[0], by) + text.slice(match.index + match[0].length);
}

function swapLines(text: string, first: number, second: number): string | null {
  const lines = text.split('\n');
  if (lines[first] === undefined || lines[second] === undefined) return null;
  [lines[first], lines[second]] = [lines[second], lines[first]];
  return lines.join('\n');
}

/** Two lines of an input change places only when they have the same shape. */
function swapAlikeLines(text: string, first: number, second: number): string | null {
  const lines = text.split('\n');
  const [a, b] = [lines[first], lines[second]];
  return a !== undefined && b !== undefined && shapeOf(a) === shapeOf(b) ? swapLines(text, first, second) : null;
}

/** The first two neighbouring words of one kind change places, so "pen 3" never becomes "3 pen". */
function swapAlikeWords(text: string): string | null {
  for (const match of text.matchAll(/(?<!\S)(\S+)([ \t]+)(?=(\S+))/g)) {
    const [pair, first, gap, second] = match;
    if (isNumber(first) !== isNumber(second) || first === second) continue;
    return text.slice(0, match.index) + second + gap + first + text.slice(match.index + pair.length + second.length);
  }
  return null;
}

/** How many questions about a changed input are asked, and how many changes are run to find them. */
export const MAX_CHANGED_INPUTS = 3;
export const MAX_CHANGED_CANDIDATES = 6;

/**
 * Inputs a little different from a visible example, of the same shape. Not every
 * one will suit the program, so more are offered than are asked. One that
 * matches a hidden test input is left out, so a question can never show a hidden
 * test.
 */
export function changedInputs(input: string, hidden: string[]): string[] {
  const body = input.trimEnd();
  const tail = input.slice(body.length);
  const lines = body.split('\n').length;
  return distinct(
    [
      replaceNumber(body, 'last', 1),
      lines >= 3 ? swapAlikeLines(body, lines - 2, lines - 1) : null,
      swapAlikeWords(body),
      replaceNumber(body, 'first', 1),
      replaceNumber(body, 'last', -1),
      lines >= 4 ? swapAlikeLines(body, 1, 2) : null,
      replaceNumber(body, 'first', -1),
    ].map((value) => (value === null ? null : value + tail)),
    [input, ...hidden],
    MAX_CHANGED_CANDIDATES,
  );
}

const OPPOSITES: Record<string, string> = {
  true: 'false', false: 'true', True: 'False', False: 'True', TRUE: 'FALSE', FALSE: 'TRUE',
  yes: 'no', no: 'yes', Yes: 'No', No: 'Yes', YES: 'NO', NO: 'YES',
};

/** Up to three outputs this program did not print. Empty when it printed nothing. */
export function wrongOutputs(output: string): string[] {
  const real = output.trimEnd();
  if (!real) return [];
  const lines = real.split('\n');
  const words = real.split(' ');
  const oneLine = lines.length === 1;
  const opposite = real.replace(/[A-Za-z]+/, (word) => OPPOSITES[word] ?? word);
  return distinct(
    [
      opposite,
      replaceNumber(real, 'last', 1),
      lines.length > 1 ? swapLines(real, 0, 1) : null,
      replaceNumber(real, 'first', -1),
      lines.length > 1 ? lines.slice(0, -1).join('\n') : null,
      oneLine && words.length > 1 ? [...words].reverse().join(' ') : null,
      oneLine && words.length > 1 ? words.slice(0, -1).join(' ') : null,
      replaceNumber(replaceNumber(real, 'last', 1) ?? '', 'last', 1),
      oneLine && words.length === 1 && real.length > 1 ? [...real].reverse().join('') : null,
      oneLine && words.length === 1 && /^[A-Za-z]/.test(real) ? real.slice(0, -1) : null,
      [...lines, lines[lines.length - 1]].join('\n'),
    ],
    [real, ''],
    3,
  );
}
