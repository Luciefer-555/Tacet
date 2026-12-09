import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXPLAIN_MIN_QUESTIONS,
  EXPLAIN_MAX_QUESTIONS,
  EXPLAIN_ANSWER_MIN_CHARS,
  EXPLAIN_ANSWER_MAX_CHARS,
  codeFeatures,
  buildQuestions,
  scoreAnswer,
  scoreSession,
  studentSafeQuestions,
} from '../lib/explainYourCode.ts';

/**
 * Explain-your-code (spec 3). Two or three questions drawn from the student's
 * own program, so they cannot be prepared in advance or answered by someone who
 * did not write it.
 */

const LOOP_AND_SORT = [
  'def solve(rows):',
  '    seen = {}',
  '    for row in sorted(rows):',
  '        if row in seen:',
  '            continue',
  '        seen[row] = len(seen)',
  '    return seen',
  'print(solve(input().split()))',
].join('\n');

const RECURSIVE = [
  'def walk(node, depth):',
  '    if node is None:',
  '        return depth',
  '    return walk(node.left, depth + 1)',
].join('\n');

const TRIVIAL = 'print(input())';

test('features are found in the code, with the line they came from', () => {
  const features = codeFeatures(LOOP_AND_SORT, 'python');
  const kinds = features.map((feature) => feature.kind);
  assert.ok(kinds.includes('loop'), `no loop found in ${kinds.join(', ')}`);
  assert.ok(kinds.includes('dictionary'));
  assert.ok(kinds.includes('library_call'));
  for (const feature of features) {
    assert.ok(feature.line >= 1, 'every feature names a line of the student code');
    assert.ok(feature.evidence.length > 0);
  }
});

test('recursion is recognised as itself, not as a plain call', () => {
  const kinds = codeFeatures(RECURSIVE, 'python').map((feature) => feature.kind);
  assert.ok(kinds.includes('recursion'), `expected recursion, got ${kinds.join(', ')}`);
});

test('two or three questions, each about something actually in the code', () => {
  const questions = buildQuestions(LOOP_AND_SORT, 'python');
  assert.ok(questions.length >= EXPLAIN_MIN_QUESTIONS && questions.length <= EXPLAIN_MAX_QUESTIONS);
  for (const question of questions) {
    assert.ok(question.prompt.length > 20);
    assert.ok(question.line >= 1);
    assert.ok(question.expectedTerms.length > 0, 'a question needs terms an answer should touch');
  }
  // A question must quote the student's own code, so it cannot be prepared.
  assert.ok(questions.some((question) => question.prompt.includes('sorted') || question.prompt.includes('seen')));
});

test('the same code always produces the same questions', () => {
  assert.deepEqual(buildQuestions(LOOP_AND_SORT, 'python'), buildQuestions(LOOP_AND_SORT, 'python'));
});

test('different programs get different questions', () => {
  assert.notDeepEqual(
    buildQuestions(LOOP_AND_SORT, 'python').map((question) => question.prompt),
    buildQuestions(RECURSIVE, 'python').map((question) => question.prompt),
  );
});

test('a program with nothing to ask about yields no questions, not filler', () => {
  assert.deepEqual(buildQuestions(TRIVIAL, 'python'), []);
  assert.deepEqual(buildQuestions('', 'python'), []);
});

test('what a student is shown holds no grading terms', () => {
  const questions = buildQuestions(LOOP_AND_SORT, 'python');
  const shown = studentSafeQuestions(questions);
  assert.equal(shown.length, questions.length);
  for (const question of shown) {
    assert.deepEqual(Object.keys(question).sort(), ['id', 'line', 'prompt']);
  }
  assert.doesNotMatch(JSON.stringify(shown), /expectedTerms/);
});

test('an answer that explains the feature scores, one that does not scores 0', () => {
  const question = { id: 'q1', prompt: 'x', line: 3, expectedTerms: [['duplicate', 'repeat'], ['dictionary', 'map', 'seen']] };
  const good = scoreAnswer(question, 'The dictionary seen records each row, so a duplicate row is skipped instead of counted twice.');
  const bad = scoreAnswer(question, 'It works because the algorithm is efficient and well structured.');
  assert.equal(good, 100);
  assert.equal(bad, 0);
});

test('each group of terms counts once, so repeating one word does not score', () => {
  const question = { id: 'q1', prompt: 'x', line: 1, expectedTerms: [['loop', 'iterate'], ['index', 'position']] };
  assert.equal(
    scoreAnswer(question, 'The loop here will iterate over the whole collection, and the loop body does the work.'),
    50,
    'half the groups touched is half the score',
  );
});

test('an answer too short to be an explanation scores 0', () => {
  const question = { id: 'q1', prompt: 'x', line: 1, expectedTerms: [['loop']] };
  assert.equal(scoreAnswer(question, 'loop'), 0);
  assert.ok(EXPLAIN_ANSWER_MIN_CHARS >= 20, 'one word is not an explanation');
  assert.ok(EXPLAIN_ANSWER_MAX_CHARS <= 4000);
});

test('an answer that only parrots the question scores 0', () => {
  const question = {
    id: 'q1',
    prompt: 'Line 3 loops over sorted(rows). Why sort first, and what breaks if you do not?',
    line: 3,
    expectedTerms: [['sort', 'order']],
  };
  assert.equal(
    scoreAnswer(question, 'Line 3 loops over sorted(rows). Why sort first, and what breaks if you do not?'),
    0,
    'copying the question back is not an explanation',
  );
});

test('a session scores as the mean of its answers, rounded', () => {
  const questions = [
    { id: 'q1', prompt: 'a', line: 1, expectedTerms: [['loop']] },
    { id: 'q2', prompt: 'b', line: 2, expectedTerms: [['dictionary']] },
  ];
  const scored = scoreSession(questions, [
    { questionId: 'q1', answer: 'The loop walks every row once, from the first row to the last one.' },
    { questionId: 'q2', answer: 'Nothing relevant here at all, just filler text to pass the length check.' },
  ]);
  assert.equal(scored.perQuestion.length, 2);
  assert.equal(scored.perQuestion[0].score, 100);
  assert.equal(scored.perQuestion[1].score, 0);
  assert.equal(scored.score, 50);
});

test('an unanswered question scores 0 and is never skipped', () => {
  const questions = [
    { id: 'q1', prompt: 'a', line: 1, expectedTerms: [['loop']] },
    { id: 'q2', prompt: 'b', line: 2, expectedTerms: [['dictionary']] },
  ];
  const scored = scoreSession(questions, [
    { questionId: 'q1', answer: 'The loop walks every row exactly once, in the order they arrive.' },
  ]);
  assert.equal(scored.perQuestion.length, 2, 'both questions are reported');
  assert.equal(scored.perQuestion[1].score, 0);
  assert.equal(scored.score, 50);
});

test('an answer for a question that was never asked is ignored', () => {
  const questions = [{ id: 'q1', prompt: 'a', line: 1, expectedTerms: [['loop']] }];
  const scored = scoreSession(questions, [
    { questionId: 'q9', answer: 'This question was never asked, so it cannot earn anything.' },
    { questionId: 'q1', answer: 'The loop walks every row exactly once, in the order they arrive.' },
  ]);
  assert.equal(scored.perQuestion.length, 1);
  assert.equal(scored.score, 100);
});
