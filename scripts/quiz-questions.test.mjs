import assert from 'node:assert/strict';
import { test } from 'node:test';
// A throwaway `_` is not something a student can be asked to explain.
test('nothing is asked about a throwaway name', async () => {
  const code = 'left, _, right = input().partition(":")\n_size = len(left)\nboth = right + left\nprint(both)';
  const evidence = await gatherEvidence({ language: 'python', code, cases: quizCases({ testCases: [{ input: 'ab:cd', hidden: false }] }, code), run: runLocalPython });
  assert.ok(evidence.candidates.length > 0);
  assert.equal(evidence.candidates.some((entry) => entry.names.some((name) => name.startsWith("_"))), false);
});

import { changedInputs, wrongOutputs } from '../lib/quiz/changes.ts';
import { codeConstants, copyable, gatherEvidence, quizCases } from '../lib/quiz/evidence.ts';
import { chooseQuestions, mentions, studentQuestions, MAX_QUIZ_QUESTIONS } from '../lib/quiz/questions.ts';
import { runLocalPython } from './fixtures/local-python.mjs';

const COUNT_DISTINCT = [
  'def solve(rows):',
  '    seen = {}',
  '    total = 0',
  '    skipped = 0',
  '    for row in sorted(rows):',
  '        if row in seen:',
  '            skipped += 1',
  '            continue',
  '        seen[row] = 1',
  '        total += 1',
  '    return total',
  '',
  'values = input().split()',
  'print(solve(values))',
].join('\n');

// No count of this input can be read off it, so the counting questions can still be asked.
const problem = (input = 'a b a b a c\n', extra = {}) => ({
  testCases: [{ input, expectedOutput: 'x', hidden: false }, { input: '4 7 4 10\n', expectedOutput: 'secret', hidden: true }],
  ...extra,
});

async function evidenceFor(code, { language = 'python', on = problem(), run = runLocalPython } = {}) {
  return gatherEvidence({ language, code, cases: quizCases(on, code), run });
}

const ask = (evidence, explanation, claims = []) => chooseQuestions({ evidence, explanation, claims, seed: 'seed' });

// ------------------------------------------------------- changing real answers

test('a wrong output always differs from the real one', () => {
  for (const real of ['7', '3.50', 'True', 'b a\nc d', 'YES', 'aa', '1 1', 'x\nx', '0']) {
    const wrong = wrongOutputs(real);
    assert.ok(wrong.length >= 1, real);
    assert.equal(new Set(wrong.map((text) => text.trimEnd())).size, wrong.length, real);
    assert.equal(wrong.some((text) => text.trimEnd() === real), false, real);
  }
  assert.deepEqual(wrongOutputs(''), [], 'printing nothing cannot be changed into a fair wrong answer');
});

test('a changed input is never one of the hidden test inputs', () => {
  assert.ok(changedInputs('4 7 4 9\n', []).includes('4 7 4 10\n'));
  assert.equal(changedInputs('4 7 4 9\n', ['4 7 4 10']).some((input) => input.trim() === '4 7 4 10'), false);
  const cases = quizCases(problem('4 7 4 9\n'), COUNT_DISTINCT);
  assert.ok(cases.length >= 2);
  assert.doesNotMatch(JSON.stringify(cases.map((entry) => entry.shown)), /4 7 4 10/);
  assert.doesNotMatch(JSON.stringify(cases), /secret/);
});

/** Each line as words and numbers: "pen 3" is "a #". A change must not alter this. */
const shape = (text) => text.trimEnd().split('\n').map((line) => line.split(/\s+/).map((word) => (/^-?\d+(\.\d+)?$/.test(word) ? '#' : 'a')).join(' '));

test('a changed input keeps the shape of the input, so "pen 3" never becomes "3 pen"', () => {
  for (const input of ['2\npen 3\nink 5\n', '3\nann 9\nbob 7\n4\n', 'apple 2 pear\n10\n', '0\n']) {
    const changed = changedInputs(input, []);
    assert.ok(changed.length >= 1, input);
    for (const entry of changed) assert.deepEqual(shape(entry), shape(input), JSON.stringify([input, entry]));
  }
});

test('a changed number never turns a count negative', () => {
  assert.equal(changedInputs('0\n', []).some((input) => input.includes('-')), false);
});

const READS_N_ROWS = 'n = int(input())\ntotal = 0\nfor _ in range(n):\n    name, count = input().split()\n    total += int(count)\nprint(total)\n';
const changedDrops = (evidence) => evidence.dropped.filter((entry) => entry.about.includes('changed input'));

test('a change the program cannot run on is replaced by another, not dropped from the quiz', async () => {
  // Raising the row count on the first line asks for a row that is not there.
  const on = { testCases: [{ input: '2\npen 3\nink 5\n', hidden: false }] };
  const cases = quizCases(on, READS_N_ROWS);
  assert.ok(cases.some((entry) => entry.changed && entry.shown.startsWith('3\n')), 'the failing change is among those tried');
  const evidence = await evidenceFor(READS_N_ROWS, { on });
  const outputs = evidence.candidates.filter((entry) => entry.kind === 'output');
  assert.deepEqual(outputs.map((entry) => entry.subject), ['output 1', 'output 2', 'output 3']);
  assert.deepEqual(changedDrops(evidence), []);
});

test('only when no change can be run is the question reported as not asked, once', async () => {
  const code = 'import sys\ndata = sys.stdin.read()\nassert data == "5 6\\n"\nprint(int(data.split()[0]) * 7)\n';
  const evidence = await evidenceFor(code, { on: { testCases: [{ input: '5 6\n', hidden: false }] } });
  assert.equal(evidence.candidates.some((entry) => entry.kind === 'output'), false);
  assert.deepEqual(changedDrops(evidence), [{ about: 'what the program prints on changed input 1', reason: 'the program does not finish cleanly on this input' }]);
});

test('a method challenge has enough changed arguments to choose from', () => {
  const on = {
    gradingMode: 'function_signature', functionName: 'add', returnType: 'int',
    parameters: [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }],
    functionTestCases: [{ inputs: { a: 20, b: 30 }, expectedOutput: 50, hidden: false }],
  };
  const cases = quizCases(on, 'class Solution { public int add(int a, int b) { return a + b; } }');
  assert.ok(cases.filter((entry) => entry.changed).length >= 3, JSON.stringify(cases.map((entry) => entry.shown)));
});

// ------------------------------------------------------- nothing that can be copied

const COPY = 'the answer can be copied from the input or the code';
const answersOf = (evidence) => Object.fromEntries(evidence.candidates.map((entry) => [`${entry.kind} ${entry.subject}`, entry.answer]));

test('a question answered by copying the input or a constant in the code is not asked', async () => {
  // `count` holds the 3 on the input's count line, and `limit` a 5 that is written in the code.
  const code = 'n = int(input())\nitems = input().split()\ncount = 0\nfor item in items:\n    count += 1\nlimit = max(5, 2)\ntotal = count * limit * 7\nprint(total)\n';
  const evidence = await evidenceFor(code, { on: { testCases: [{ input: '3\na b c\n', hidden: false }] } });
  const asked = answersOf(evidence);
  assert.equal(asked['value count'], undefined, JSON.stringify(asked));
  assert.equal(asked['value limit'], undefined);
  assert.equal(asked['loop line 4'], undefined, 'three passes, and 3 is on the input');
  assert.equal(asked['value total'], '105', 'what has to be worked out is still asked');
  for (const about of ['the value of `count`', 'the value of `limit`', 'the loop on line 4']) {
    assert.ok(evidence.dropped.some((entry) => entry.about === about && entry.reason === COPY), `${about}: ${JSON.stringify(evidence.dropped)}`);
  }
});

test('an output that is only a word written in the code is not asked about', async () => {
  const evidence = await evidenceFor('input()\nprint("none")\n', { on: { testCases: [{ input: '4 7\n', hidden: false }] } });
  assert.equal(evidence.candidates.some((entry) => entry.kind === 'output'), false);
  assert.ok(evidence.dropped.some((entry) => entry.about === 'what the program prints on changed input 1' && entry.reason === COPY), JSON.stringify(evidence.dropped));
});

test('a list, tuple or dict written in the code is copyable as a whole', () => {
  const written = codeConstants('primes = [2, 3, 5]\npair = ("ink", "pen")\nprices = {"a": 1, "b": 2}\ngrid = [[7, 8], [9, 4]]\n# [6, 6]\n', 'python');
  assert.equal(copyable('2, 3, 5', '9\n', written), true, 'the values a loop over the list gave');
  assert.equal(copyable('[2, 3, 5]', '9\n', written), true);
  assert.equal(copyable("('ink', 'pen')", '9\n', written), true, 'quote style hides nothing');
  assert.equal(copyable("{'a': 1, 'b': 2}", '9\n', written), true);
  assert.equal(copyable('[[7, 8], [9, 4]]', '9\n', written), true);
  assert.equal(copyable('3, 2, 5', '9\n', written), false, 'another order has to be worked out');
  assert.equal(copyable('6, 6', '9\n', written), false, 'a comment is not a constant');
});

test('copying means the whole value as written, not a part of a longer one', () => {
  const none = codeConstants('', 'python');
  assert.equal(copyable('3', '3\na b c\n', none), true);
  assert.equal(copyable('3', '30 13 3.5 -3\n', none), false);
  assert.equal(copyable("'pen'", 'pen 3\n', none), true, 'quotes around a text value hide nothing');
  assert.equal(copyable('1, 2, 3', '1 2 3\n', none), true, 'a run of values read off one line');
  assert.equal(copyable('[1, 2, 3]', '1,2,3\n', none), true);
  assert.equal(copyable('6', '1 2 3\n', none), false);
  assert.equal(copyable('5', '1 2\n', codeConstants('limit = 5  # not 9\nname = "9"\n', 'python')), true);
  assert.equal(copyable('7', '1 2\n', codeConstants('x = 1  # 7\n', 'python')), false, 'a comment is not a constant');
  assert.equal(copyable('2', '9\n', codeConstants('half = n // 2\n', 'python')), true);
});

// ------------------------------------------------------- proven keys

test('every answer key is what the code really did', async () => {
  const evidence = await evidenceFor(COUNT_DISTINCT);
  const { questions } = ask(evidence, 'My solution stores each row in seen and adds one to total when it is new.');
  assert.equal(questions.length, MAX_QUIZ_QUESTIONS);
  const answer = (question) => question.options.find((option) => option.id === question.key).text;

  for (const question of questions) {
    assert.ok(question.proof.length > 10, 'each question says how its answer was proven');
    assert.equal(question.options.filter((option) => option.text === answer(question)).length, 1);
    assert.ok(question.options.length >= 3);
    if (question.kind === 'output') {
      // Run the program again, here, on the input the question shows.
      const [again] = await runLocalPython({ language: 'python', programs: [{ code: COUNT_DISTINCT, stdin: question.input }] });
      assert.equal(answer(question), again.stdout.trimEnd());
    }
  }
  const everything = evidence.candidates;
  const find = (kind, subject) => everything.find((entry) => entry.kind === kind && entry.subject === subject);
  assert.equal(find('value', 'seen').answer, "{'a': 1, 'b': 1, 'c': 1}");
  assert.equal(find('returned', 'solve').answer, '3');
  assert.equal(find('loop', 'line 5').answer, '6');
  assert.equal(find('branch', 'line 6').answer, '3');
});

test('an answer that changes from run to run is dropped, not asked', async () => {
  const evidence = await evidenceFor('import random\npick = random.random()\nn = 5\nn += 1\nprint(n)\n');
  assert.equal(evidence.candidates.some((entry) => entry.subject === 'pick'), false);
  assert.ok(evidence.dropped.some((entry) => entry.about.includes('pick') && /two runs/.test(entry.reason)), JSON.stringify(evidence.dropped));
  assert.ok(evidence.candidates.some((entry) => entry.subject === 'n'), 'what is stable is still asked');
});

test('an output that changes from run to run drops every question from that run', async () => {
  const evidence = await evidenceFor('import random\nn = 1\nn += 1\nprint(random.random(), n)\n');
  assert.deepEqual(evidence.candidates, []);
  assert.ok(evidence.dropped.length > 0);
  assert.deepEqual(ask(evidence, 'It prints a random number.').questions, []);
});

test('code that fails leaves nothing to ask, and says why', async () => {
  const evidence = await evidenceFor('print(1 / 0)\n');
  assert.deepEqual(evidence.candidates, []);
  assert.ok(evidence.dropped.every((entry) => entry.reason.length > 5));
});

test('a program too large to follow is still asked about its output only', async () => {
  const evidence = await evidenceFor(`${COUNT_DISTINCT}\n${'# padding\n'.repeat(5500)}`);
  assert.ok(evidence.candidates.length > 0);
  assert.ok(evidence.candidates.every((entry) => entry.kind === 'output'));
});

test('another language is asked only what its real output proves', async () => {
  const run = async ({ programs }) => programs.map(({ stdin }) => ({
    stdout: `${stdin.trim().split(/\s+/).reduce((sum, value) => sum + Number(value), 0)}\n`,
    stderr: '', exitCode: 0, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false,
  }));
  const evidence = await evidenceFor('fn main() { /* sums */ }', { language: 'rust', run });
  const { questions } = ask(evidence, 'It adds the numbers.');
  assert.ok(questions.length >= 1 && questions.length < MAX_QUIZ_QUESTIONS, 'fewer than five when fewer can be proven');
  assert.ok(questions.every((question) => question.kind === 'output' && question.about === 'whole_program'));
});

test('a method challenge is asked what the method returns for new arguments', async () => {
  const on = {
    gradingMode: 'function_signature', functionName: 'add', returnType: 'int',
    parameters: [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }],
    functionTestCases: [{ inputs: { a: 2, b: 3 }, expectedOutput: 5, hidden: false }, { inputs: { a: 2, b: 4 }, expectedOutput: 6, hidden: true }],
  };
  const cases = quizCases(on, 'class Solution { public int add(int a, int b) { return a + b; } }');
  assert.ok(cases.length >= 2);
  assert.ok(cases[0].program.code.includes('class Main'));
  assert.ok(cases.every((entry) => entry.shown.startsWith('add(')));
  assert.equal(cases.some((entry) => entry.shown === 'add(a = 2, b = 4)'), false, 'the hidden case is not shown');
});

// ------------------------------------------------------- the audit's false questions

test('the false questions from the audit are gone', async () => {
  const code = [
    '"""Solve it.',
    'for each row: if row in seen, recurse by calling solve(solve(rows))',
    '"""',
    'label = "while x: solve(rows) // sorted(rows)"',
    'link = "http://example.com/a"  # for i in range(9): pass',
    'def solve(n):',
    '    half = n // 2',
    '    return half',
    '',
    'print(solve(int(input())))',
  ].join('\n');
  const evidence = await evidenceFor(code, { on: { testCases: [{ input: '9\n', expectedOutput: '4', hidden: false }] } });
  const asked = JSON.stringify(evidence.candidates);
  assert.equal(evidence.candidates.some((entry) => ['loop', 'branch'].includes(entry.kind)), false, asked);
  assert.equal(evidence.candidates.some((entry) => entry.names.some((name) => ['x', 'row', 'rows', 'i', 'label', 'link'].includes(name))), false, asked);
  const { questions } = ask(evidence, 'It halves the number.');
  assert.equal(questions.some((question) => question.kind === 'callers'), false, 'nobody is asked whether plain code is recursive');
  assert.equal(evidence.candidates.find((entry) => entry.kind === 'returned').answer, '4');
});

// ------------------------------------------------------- two on, three off

test('two questions are about what was explained and three about what was not', async () => {
  const evidence = await evidenceFor(COUNT_DISTINCT);
  const explanation = 'I keep every row in seen, and total counts the new ones.';
  const { questions } = ask(evidence, explanation);
  assert.deepEqual(questions.map((question) => question.about), ['explained', 'explained', 'not_explained', 'not_explained', 'not_explained']);
  for (const question of questions.filter((entry) => entry.about === 'explained')) {
    assert.ok(question.names.some((name) => mentions(explanation, name)), question.prompt);
  }
  for (const question of questions.filter((entry) => entry.about === 'not_explained')) {
    assert.equal(question.names.some((name) => mentions(explanation, name)), false, question.prompt);
  }
  assert.equal(new Set(questions.map((question) => question.id)).size, 5);
});

test('a name is mentioned as a word, or as its parts, and a lone letter only when marked', () => {
  assert.equal(mentions('I use seen to skip repeats', 'seen'), true);
  assert.equal(mentions('I have not foreseen it', 'seen'), false);
  assert.equal(mentions('It counts the rows it has read', 'row_counts'), true);
  assert.equal(mentions('A list is made and I add to it', 'a'), false);
  assert.equal(mentions('The variable `a` holds the first number', 'a'), true);
});

// ------------------------------------------------------- consistency

test('a statement is asked about again from another angle, and each choice knows whether it agrees', async () => {
  const evidence = await evidenceFor(COUNT_DISTINCT);
  const { questions } = ask(evidence, 'seen is a list of the rows and total goes down each time.', [
    { quote: 'seen is a list of the rows', kind: 'type', name: 'seen', value: 'list' },
    { quote: 'total goes down each time', kind: 'direction', name: 'total', value: 'decreases' },
  ]);
  const [first, second] = questions;
  assert.equal(first.claim.quote, 'seen is a list of the rows');
  assert.equal(first.claim.agrees.includes(first.key), false, 'the real answer is a dictionary');
  assert.ok(first.claim.agrees.length >= 1, 'and a list is on offer');
  assert.equal(second.kind, 'sequence');
  assert.ok(second.claim.agrees.length >= 1 && !second.claim.agrees.includes(second.key));
});

test('a claim about recursion is asked as where the calls come from', async () => {
  const evidence = await evidenceFor('def solve(n):\n    return n * 2\n\nprint(solve(int(input())))\n', { on: { testCases: [{ input: '4\n', expectedOutput: '8', hidden: false }] } });
  const { questions } = ask(evidence, 'solve calls itself until it is done', [{ quote: 'solve calls itself until it is done', kind: 'recursion', name: 'solve', value: true }]);
  const question = questions.find((entry) => entry.kind === 'callers');
  assert.match(question.options.find((option) => option.id === question.key).text, /^Only from outside/);
  assert.equal(question.claim.agrees.includes(question.key), false);
});

// ------------------------------------------------------- what the browser gets

test('the browser gets no key, no proof and no hint of what agrees', async () => {
  const evidence = await evidenceFor(COUNT_DISTINCT);
  const { questions } = ask(evidence, 'seen is a list', [{ quote: 'seen is a list', kind: 'type', name: 'seen', value: 'list' }]);
  for (const question of studentQuestions(questions)) {
    assert.deepEqual(Object.keys(question).sort(), ['id', 'input', 'line', 'options', 'prompt']);
    for (const option of question.options) assert.deepEqual(Object.keys(option).sort(), ['id', 'text']);
  }
});

test('the right choice is not always in the same place, and the order is fixed for one student', async () => {
  const evidence = await evidenceFor(COUNT_DISTINCT);
  const keys = new Set();
  for (const seed of ['one', 'two', 'three', 'four', 'five', 'six']) {
    const { questions } = chooseQuestions({ evidence, explanation: '', claims: [], seed });
    questions.forEach((question) => keys.add(question.key));
    assert.deepEqual(chooseQuestions({ evidence, explanation: '', claims: [], seed }).questions, questions);
  }
  assert.ok(keys.size >= 3, [...keys].join());
});

// ------------------------------------------------------- order that Python does not fix

/** Every value here follows the order of a set of words, which Python shuffles on every start. */
const UNORDERED = {
  'a loop': 'words = set(input().split())\nout = []\nfor w in words:\n    out.append(w)\nprint(len(out))\n',
  'a comprehension': 'words = set(input().split())\nout = [w for w in words]\nprint(len(out))\n',
  'list()': 'words = set(input().split())\nout = list(words)\nprint(len(out))\n',
  'join': 'words = set(input().split())\nout = "-".join(words)\nprint(len(out))\n',
  'unpacking': 'words = set(input().split())\nout, last = words\nprint(len(words))\n',
  'a star': 'words = set(input().split())\nout = [*words]\nprint(len(out))\n',
  'pop': 'words = set(input().split())\nout = words.pop()\nprint(1)\n',
  'text of the set': 'words = set(input().split())\nout = str(words)\nprint(len(out))\n',
  'an f-string': 'words = set(input().split())\nout = f"{words}"\nprint(len(out))\n',
};

test('a value that follows the order of a set of words is never asked, even when runs agree by luck', async () => {
  // Two words agree by luck half the time, so one pass here would prove little.
  await Promise.all(Object.entries(UNORDERED).flatMap(([name, code]) => [1, 2, 3].map(async () => {
    const evidence = await evidenceFor(code, { on: { testCases: [{ input: 'pear fig\n', hidden: false }] } });
    assert.equal(evidence.candidates.some((entry) => entry.subject === 'out'), false, name);
  })));
});

test('a set whose order does not matter is still asked about', async () => {
  const evidence = await evidenceFor('words = set(input().split())\ntotal = 0\nfor w in words:\n    total += 1\nout = sorted(words)\nprint(total)\n', { on: { testCases: [{ input: 'pear fig kiwi\n', hidden: false }] } });
  const answer = (subject) => evidence.candidates.find((entry) => entry.kind === 'value' && entry.subject === subject)?.answer;
  assert.equal(answer('total'), '3', JSON.stringify(evidence.dropped));
  assert.equal(answer('out'), "['fig', 'kiwi', 'pear']");
});
