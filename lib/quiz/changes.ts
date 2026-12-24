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
  return text.slice(0, match.index) + nudge(match[0], by) + text.slice(match.index + match[0].length);
}

function swapLines(text: string, first: number, second: number): string | null {
  const lines = text.split('\n');
  if (lines[first] === undefined || lines[second] === undefined) return null;
  [lines[first], lines[second]] = [lines[second], lines[first]];
  return lines.join('\n');
}

function swapFirstWords(text: string): string | null {
  const match = /(\S+)([ \t]+)(\S+)/.exec(text);
  if (!match) return null;
  return text.slice(0, match.index) + match[3] + match[2] + match[1] + text.slice(match.index + match[0].length);
}

export const MAX_CHANGED_INPUTS = 3;

/**
 * Inputs a little different from a visible example. One that matches a hidden
 * test input is left out, so a question can never show a hidden test.
 */
export function changedInputs(input: string, hidden: string[]): string[] {
  const body = input.trimEnd();
  const tail = input.slice(body.length);
  const lines = body.split('\n').length;
  return distinct(
    [
      replaceNumber(body, 'last', 1),
      lines >= 3 ? swapLines(body, lines - 2, lines - 1) : null,
      swapFirstWords(body),
      replaceNumber(body, 'first', 1),
    ].map((value) => (value === null ? null : value + tail)),
    [input, ...hidden],
    MAX_CHANGED_INPUTS,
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
