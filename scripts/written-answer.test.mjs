import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCreateRequest, chooseTemplate, detailsProblem, newDraft, previewOf, scheduleProblem, summaryLines } from '../lib/postingForm.ts';
import { answerKindOf, availableTemplates, PROBLEM_TEMPLATES, resolveCreateTemplate } from '../lib/problemTemplates.ts';
import { rubricSchema, writtenAnswerSchema, WRITTEN_LIMITS } from '../lib/writtenAnswer.ts';
import { studentSafeSubmission } from '../lib/submissionAttempts.ts';

test('a written answer is a template the company reviews itself', () => {
  const template = PROBLEM_TEMPLATES.written;
  assert.equal(template.enabled, true);
  assert.equal(template.family, 'written');
  assert.equal(template.grading, 'company_review');
  assert.equal(template.defaultAttempts, 1);
  assert.equal(template.aiAssistedOption, false);
  assert.deepEqual(template.languages, []);
  assert.equal(answerKindOf({ templateKind: 'written' }), 'written');
  assert.ok(availableTemplates().some((t) => t.kind === 'written'));
  assert.ok(!availableTemplates({ codingOnly: true }).some((t) => t.kind === 'written'));
  assert.equal(resolveCreateTemplate({ templateKind: 'written' }, 'written').ok, true);
  assert.equal(resolveCreateTemplate({ templateKind: 'written' }, 'quiz').ok, false);
  assert.equal(resolveCreateTemplate({ templateKind: 'written', aiRound: { enabled: true } }, 'written').ok, false);
});

test('the answer and the rubric are trimmed, required and bounded', () => {
  assert.equal(writtenAnswerSchema.parse('  because  '), 'because');
  for (const bad of ['', '   ', 5, undefined, 'x'.repeat(WRITTEN_LIMITS.answerChars + 1)]) assert.equal(writtenAnswerSchema.safeParse(bad).success, false);
  assert.equal(rubricSchema.parse(' name a trade-off '), 'name a trade-off');
  for (const bad of ['', '  ', undefined, 'x'.repeat(WRITTEN_LIMITS.rubricChars + 1)]) assert.equal(rubricSchema.safeParse(bad).success, false);
});

const draft = (extra = {}) => ({
  ...chooseTemplate(newDraft(), 'written'),
  title: 'Design a cache',
  description: 'How would you expire entries?',
  rubric: ' Names one trade-off. ',
  ...extra,
});

test('the posting form asks for a rubric and sends it with the challenge', () => {
  assert.equal(detailsProblem(draft(), false), null);
  assert.match(detailsProblem(draft({ rubric: '  ' }), false), /rubric/i);
  assert.equal(scheduleProblem(draft({ attempts: '' }), { isMentor: false }), null);

  const { url, body } = buildCreateRequest(draft(), { isMentor: false });
  assert.equal(url, '/api/problems/create');
  assert.deepEqual([body.templateKind, body.problemFormat, body.rubric], ['written', 'open_ended', 'Names one trade-off.']);
  for (const field of ['maxAttempts', 'timeLimit', 'questions', 'testCases', 'language', 'aiRound']) assert.equal(field in body, false, field);
});

test('the preview never carries the rubric, and the summary says who reviews', () => {
  assert.doesNotMatch(JSON.stringify(previewOf(draft())), /trade-off/);
  const lines = summaryLines(draft(), { isMentor: false }).join(' ');
  assert.match(lines, /submit once/);
  assert.match(lines, /you review/i);
});

test('a student is told nothing about tests, and never sees the advisory note', () => {
  const safe = studentSafeSubmission({ answerKind: 'written', content: 'mine', correctnessTier: null, advisoryNote: { text: 'weak' } });
  assert.equal(safe.feedback, null);
  assert.equal('advisoryNote' in safe, false);
  assert.equal(safe.content, 'mine');
});
