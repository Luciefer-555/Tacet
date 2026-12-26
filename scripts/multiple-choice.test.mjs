import assert from 'node:assert/strict';
import { test } from 'node:test';

import { gradeAnswers, quizDraftSchema, splitQuiz } from '../lib/multipleChoice.ts';
import { buildCreateRequest, chooseTemplate, detailsProblem, newDraft, previewOf, scheduleProblem, summaryLines } from '../lib/postingForm.ts';
import { answerKindOf, availableTemplates, PROBLEM_TEMPLATES, resolveCreateTemplate } from '../lib/problemTemplates.ts';

const DRAFT = [
  { prompt: 'Which sorts in place?', options: ['merge sort', 'heap sort'], correct: 1 },
  { prompt: '2 + 2', options: ['3', '4', '5'], correct: 1 },
  { prompt: 'HTTP 404 means', options: ['not found', 'forbidden'], correct: 0 },
];

test('the key is split from the questions students see', () => {
  const { quiz, key } = splitQuiz(quizDraftSchema.parse(DRAFT));
  assert.deepEqual(key, [1, 1, 0]);
  assert.equal(quiz.length, 3);
  for (const question of quiz) assert.deepEqual(Object.keys(question).sort(), ['options', 'prompt']);
});

test('a question with no correct option marked cannot be published', () => {
  const { correct: _gone, ...unmarked } = DRAFT[0];
  for (const bad of [unmarked, { ...DRAFT[0], correct: 2 }, { ...DRAFT[0], correct: -1 }, { ...DRAFT[0], correct: '1' }]) {
    assert.equal(quizDraftSchema.safeParse([bad]).success, false, JSON.stringify(bad));
  }
});

test('a question needs text and two to eight different options', () => {
  const bad = [
    [],
    [{ ...DRAFT[0], prompt: '   ' }],
    [{ ...DRAFT[0], options: ['only'], correct: 0 }],
    [{ ...DRAFT[0], options: ['a', ' a '], correct: 0 }],
    [{ ...DRAFT[0], options: ['a', ''], correct: 0 }],
    [{ ...DRAFT[0], options: Array.from({ length: 9 }, (_, i) => String(i)), correct: 0 }],
    Array.from({ length: 51 }, () => DRAFT[0]),
    [{ ...DRAFT[0], answer: 1 }],
  ];
  for (const draft of bad) assert.equal(quizDraftSchema.safeParse(draft).success, false, JSON.stringify(draft).slice(0, 80));
});

test('grading counts the marked options and nothing else', () => {
  const { quiz, key } = splitQuiz(quizDraftSchema.parse(DRAFT));
  assert.deepEqual(gradeAnswers(quiz, key, [1, 1, 0]), { ok: true, answers: [1, 1, 0], correct: 3, total: 3, score: 1 });
  assert.deepEqual(gradeAnswers(quiz, key, [0, 1, 1]), { ok: true, answers: [0, 1, 1], correct: 1, total: 3, score: 1 / 3 });
  assert.deepEqual(gradeAnswers(quiz, key, [0, 0, 1]).score, 0);
});

test('answers that do not fit the questions are refused, not graded', () => {
  const { quiz, key } = splitQuiz(quizDraftSchema.parse(DRAFT));
  for (const answers of [undefined, 'x', [], [1, 1], [1, 1, 0, 0], [2, 1, 0], [1, 3, 0], [1.5, 1, 0], ['1', 1, 0], [-1, 1, 0]]) {
    assert.equal(gradeAnswers(quiz, key, answers).ok, false, JSON.stringify(answers));
  }
});

test('a challenge whose key does not fit its questions is never graded', () => {
  const { quiz } = splitQuiz(quizDraftSchema.parse(DRAFT));
  assert.throws(() => gradeAnswers(quiz, [1], [1, 1, 0]), /key/);
  assert.throws(() => gradeAnswers(quiz, undefined, [1, 1, 0]), /key/);
});

test('multiple choice is a template of its own: one attempt, no sandbox language, no assistant', () => {
  const template = PROBLEM_TEMPLATES.multiple_choice;
  assert.equal(template.enabled, true);
  assert.equal(template.family, 'quiz');
  assert.equal(template.grading, 'answer_key');
  assert.deepEqual(template.languages, []);
  assert.equal(template.defaultAttempts, 1);
  assert.equal(template.aiAssistedOption, false);
  assert.equal(answerKindOf({ templateKind: 'multiple_choice' }), 'multiple_choice');
  assert.equal(answerKindOf({ templateKind: 'algorithm' }), null);
  assert.equal(answerKindOf({ problemFormat: 'open_ended' }), null);
  assert.ok(availableTemplates().some((t) => t.kind === 'multiple_choice'));
  assert.ok(!availableTemplates({ codingOnly: true }).some((t) => t.kind === 'multiple_choice'), 'the pilot limits mentors to coding');
  assert.equal(resolveCreateTemplate({ templateKind: 'multiple_choice' }, 'quiz').ok, true);
  assert.equal(resolveCreateTemplate({ templateKind: 'multiple_choice' }, 'coding').ok, false);
  assert.equal(resolveCreateTemplate({ templateKind: 'multiple_choice', aiRound: { enabled: true } }, 'quiz').ok, false);
});

const quizDraft = (extra = {}) => ({
  ...chooseTemplate(newDraft(), 'multiple_choice'),
  title: ' Basics ',
  description: 'Pick one each.',
  questions: DRAFT,
  ...extra,
});

test('the posting form asks for marked questions and sends them with the challenge', () => {
  assert.equal(detailsProblem(quizDraft(), false), null, 'there is no solution to run');
  assert.match(detailsProblem(quizDraft({ questions: [{ ...DRAFT[0], correct: -1 }] }), false), /correct option/);
  assert.match(detailsProblem(chooseTemplate({ ...newDraft(), title: 't', description: 'd' }, 'multiple_choice'), false), /text/);
  assert.equal(scheduleProblem(quizDraft({ attempts: '' }), { isMentor: false }), null, 'attempts are not asked for');

  const { url, body } = buildCreateRequest(quizDraft(), { isMentor: false });
  assert.equal(url, '/api/problems/create');
  assert.deepEqual([body.templateKind, body.problemFormat, body.title], ['multiple_choice', 'open_ended', 'Basics']);
  assert.deepEqual(body.questions, DRAFT);
  for (const field of ['maxAttempts', 'timeLimit', 'testCases', 'language', 'aiRound']) assert.equal(field in body, false, field);
});

test('the preview and summary show the questions without the marks', () => {
  const preview = previewOf(quizDraft());
  assert.deepEqual(preview.quiz, DRAFT.map(({ prompt, options }) => ({ prompt, options })));
  assert.equal(preview.dbType, null);
  const lines = summaryLines(quizDraft(), { isMentor: false }).join(' ');
  assert.match(lines, /3 questions/);
  assert.match(lines, /submit once/);
  assert.doesNotMatch(lines, /query/);
});
