import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  buildCreateRequest,
  chooseTemplate,
  detailsProblem,
  newDraft,
  previewOf,
  retitle,
  scheduleProblem,
  suggestTemplate,
  summaryLines,
} from '../lib/postingForm.ts';
import { availableTemplates, PROBLEM_TEMPLATES } from '../lib/problemTemplates.ts';

/** The three-step posting form, without React: what it suggests, refuses, says and sends. */

const ROOT = path.resolve(import.meta.dirname, '..');
const COMPANY = { isMentor: false };
const MENTOR = { isMentor: true };

const coding = (kind = 'algorithm', extra = {}) => ({
  ...chooseTemplate(newDraft(), kind),
  title: 'Sum',
  description: 'Print the sum.',
  tests: [{ input: '1 2', expectedOutput: '3', hidden: false }, { input: '2 2', expectedOutput: '4', hidden: true }],
  referenceSolution: 'print(1)',
  starterCode: PROBLEM_TEMPLATES[kind].startsFromCode ? 'print(0)' : '',
  ...extra,
});
const query = (kind, extra = {}) => ({
  ...chooseTemplate(newDraft(), kind), title: 'Engineers', description: 'List them.',
  schemaDefinition: 'CREATE TABLE t (id INT);', referenceQuery: 'SELECT id FROM t', ...extra,
});

test('a title keyword suggests a template, by whole word, and an ordinary title suggests none', () => {
  const all = availableTemplates();
  assert.equal(suggestTemplate('Write an SQL query for monthly revenue', all), 'sql');
  assert.equal(suggestTemplate('Slow MongoDB query', all), 'mongo');
  assert.equal(suggestTemplate('Fix the broken checkout', all), 'debugging');
  assert.equal(suggestTemplate('Review this payment code', all), 'code_review');
  assert.equal(suggestTemplate('Count product reviews', all), null, '"reviews" is not "review"');
  assert.equal(suggestTemplate('Add a prefix to every line', all), null, '"prefix" is not "fix"');
  assert.equal(suggestTemplate('Sum of numbers', all), null);
});

test('a template the poster cannot use is never suggested', () => {
  const pilotMentor = availableTemplates({ codingOnly: true });
  assert.equal(suggestTemplate('Write an SQL query', pilotMentor), null);
  for (const title of ['DevOps docker task', 'Data science notebook', 'Project task']) {
    assert.equal(suggestTemplate(title, availableTemplates()), null, title);
  }
});

test('typing a title keeps the suggestion current and never wipes work already done', () => {
  const all = availableTemplates();
  const typed = (draft, ...titles) => titles.reduce((current, title) => retitle(current, title, all), draft);
  assert.equal(typed(newDraft(), 'Fix', 'Fix the bug').kind, 'debugging');
  assert.equal(typed(newDraft(), 'Fix', 'Fixture planner').kind, 'algorithm', 'a half-typed word does not stick');
  assert.equal(typed(newDraft(), 'Fix', 'Fixture planner').title, 'Fixture planner');

  const started = query('sql');
  const renamed = retitle(started, 'Fix the monthly report', all);
  assert.equal(renamed.kind, 'sql');
  assert.equal(renamed.schemaDefinition, started.schemaDefinition);
  assert.equal(retitle(coding(), 'SQL parser', all).kind, 'algorithm');
});

test('changing the template turns the AI assistant off and drops what does not fit', () => {
  const on = { ...coding('debugging'), aiAssistant: true };
  assert.equal(chooseTemplate(on, 'code_review').aiAssistant, false, 'the assistant is off until it is chosen again');
  assert.equal(chooseTemplate(query('sql'), 'mongo').schemaDefinition, '', 'SQL text is not MongoDB data');
  const manyLanguages = { ...coding(), otherLanguages: ['java'], functionGrading: true };
  const moved = chooseTemplate(manyLanguages, 'debugging');
  assert.deepEqual([moved.otherLanguages, moved.functionGrading], [[], false]);
});

test('the AI assistant is sent only for a template that allows it', () => {
  for (const kind of ['algorithm', 'sql', 'mongo']) {
    const draft = kind === 'algorithm' ? coding(kind) : query(kind);
    const { body } = buildCreateRequest({ ...draft, aiAssistant: true }, COMPANY);
    assert.equal('aiRound' in body, false, kind);
    assert.doesNotMatch(summaryLines({ ...draft, aiAssistant: true }, COMPANY).join(' '), /assistant/i, kind);
  }
  for (const kind of ['debugging', 'code_review']) {
    assert.equal('aiRound' in buildCreateRequest(coding(kind), COMPANY).body, false, `${kind} is off by default`);
    assert.deepEqual(buildCreateRequest(coding(kind, { aiAssistant: true }), COMPANY).body.aiRound, { enabled: true });
  }
});

test('a coding draft becomes the request the create route takes', () => {
  const { url, body } = buildCreateRequest(coding('algorithm', { otherLanguages: ['java'] }), COMPANY);
  assert.equal(url, '/api/problems/create');
  assert.equal(body.templateKind, 'algorithm');
  assert.equal(body.problemFormat, 'coding');
  assert.equal(body.gradingMode, 'stdin_stdout');
  assert.equal(body.language, 'python');
  assert.deepEqual(body.enabledLanguages, ['python', 'java']);
  assert.equal(body.testCases.length, 2);
  assert.equal(body.maxAttempts, 3);
  assert.equal('starterCode' in body, false, 'an empty box is not sent as code');
  assert.equal('collegeIds' in body, false, 'open to all leaves a coding challenge to its link');
  assert.equal('timeLimit' in body, false);
});

test('blank test rows are not sent, and a test with no input still is', () => {
  const tests = [{ input: '', expectedOutput: '', hidden: false }, { input: '', expectedOutput: 'hello', hidden: true }];
  assert.deepEqual(buildCreateRequest(coding('algorithm', { tests }), COMPANY).body.testCases, [tests[1]]);
});

test('a Java method draft carries its signature and matching starting code', () => {
  const draft = coding('algorithm', {
    language: 'java', functionGrading: true, functionName: 'twice', returnType: 'int', parameters: [{ name: 'n', type: 'int' }],
    functionTests: [{ inputsJson: '{"n": 2}', expectedOutput: '4', hidden: false }],
  });
  const { body } = buildCreateRequest(draft, COMPANY);
  assert.equal(body.gradingMode, 'function_signature');
  assert.deepEqual(body.enabledLanguages, ['java']);
  assert.deepEqual(body.functionTestCases, [{ inputs: { n: 2 }, expectedOutput: 4, hidden: false }]);
  assert.match(body.starterCode.java, /class Solution[\s\S]*public int twice\(int n\)/);
  assert.match(detailsProblem({ ...draft, functionTests: [{ inputsJson: 'nope', expectedOutput: '4', hidden: false }] }, true), /Test 1/);
});

test('a query draft open to all names no college: students open it with the link, as they open a coding one', () => {
  const { url, body } = buildCreateRequest(query('sql', { rowOrderMatters: true }), COMPANY);
  assert.equal(url, '/api/db-problems/create');
  assert.equal(body.dbType, 'sql');
  assert.equal(body.resultComparisonMode, 'ordered');
  assert.equal('collegeIds' in body, false);
  for (const draft of [query('sql'), coding()]) assert.match(summaryLines(draft, COMPANY).join(' '), /Any student with your link can take part/);
  assert.equal('maxAttempts' in body, false);
  assert.equal(buildCreateRequest(query('mongo'), COMPANY).body.dbType, 'mongodb');
});

test('chosen colleges are sent, and a mentor never sends any', () => {
  const chosen = { audience: 'colleges', collegeIds: ['COLLEGE_B'] };
  assert.deepEqual(buildCreateRequest(coding('algorithm', chosen), COMPANY).body.collegeIds, ['COLLEGE_B']);
  assert.equal('collegeIds' in buildCreateRequest(query('sql', chosen), MENTOR).body, false);
});

test('step 1 says what is missing, one thing at a time', () => {
  assert.match(detailsProblem(newDraft(), false), /title/i);
  assert.match(detailsProblem({ ...newDraft(), title: 'x' }, false), /description/i);
  assert.match(detailsProblem(coding('algorithm', { tests: [] }), true), /test/i);
  assert.match(detailsProblem(coding('debugging', { starterCode: ' ' }), true), /code students will start from/);
  assert.match(detailsProblem(coding('debugging', { tests: [{ input: '1', expectedOutput: '1', hidden: false }] }), true), /hidden test/);
  assert.match(detailsProblem(coding(), false), /solution/i, 'an unverified solution cannot go on');
  assert.equal(detailsProblem(coding(), true), null);
  assert.match(detailsProblem(query('sql', { schemaDefinition: '' }), false), /data/i);
  assert.match(detailsProblem(query('sql', { referenceQuery: '' }), false), /query/i);
  assert.equal(detailsProblem(query('sql'), false), null, 'a query is run by the server when it is published');
});

test('a new challenge closes two weeks from now, unless the poster clears or changes it', () => {
  const now = new Date(2030, 0, 30, 9, 5, 42);
  assert.equal(newDraft(now).closesAt, '2030-02-13T09:05', 'in the poster\'s own time, as the field shows it');
  const days = (new Date(newDraft().closesAt).getTime() - Date.now()) / 86_400_000;
  assert.ok(Math.abs(days - 14) < 0.1, String(days));

  const kept = buildCreateRequest(coding('algorithm', { closesAt: newDraft(now).closesAt }), COMPANY).body;
  assert.equal(kept.closesAt, new Date(2030, 1, 13, 9, 5).toISOString());
  const cleared = coding('algorithm', { closesAt: '' });
  assert.equal('closesAt' in buildCreateRequest(cleared, COMPANY).body, false);
  assert.equal(scheduleProblem(cleared, COMPANY), null);
  assert.match(summaryLines(cleared, COMPANY).join(' '), /has no closing date/);
});

test('step 2 refuses a schedule or audience that cannot work', () => {
  assert.equal(scheduleProblem(coding(), COMPANY), null, 'the defaults are ready to publish');
  assert.match(scheduleProblem(coding('algorithm', { audience: 'colleges' }), COMPANY), /college/i);
  assert.match(scheduleProblem(coding('algorithm', { opensAt: '2030-01-02T10:00', closesAt: '2030-01-01T10:00' }), COMPANY), /clos/i);
  assert.match(scheduleProblem(coding('algorithm', { closesAt: '2020-01-01T10:00' }), COMPANY), /past/i);
  assert.match(scheduleProblem(coding('algorithm', { attempts: '11' }), COMPANY), /attempts/i);
  assert.match(scheduleProblem(coding('algorithm', { attempts: '1.5' }), COMPANY), /attempts/i);
  assert.match(scheduleProblem(coding('algorithm', { timeLimit: '0' }), MENTOR), /minutes/i);
  assert.equal(scheduleProblem(query('sql'), COMPANY), null, 'the link reaches students before any college is on TACET');
});

test('the summary is plain words, and claims AI ranking only where it happens', () => {
  assert.equal(summaryLines(coding(), COMPANY)[0], 'Students write Python, we run your 2 tests (1 hidden), AI ranks the results.');
  assert.match(summaryLines(coding('debugging'), COMPANY)[0], /^Students fix your Python program/);
  assert.match(summaryLines(query('sql'), COMPANY)[0], /^Students write one SQL query, we compare its rows with yours/);
  assert.doesNotMatch(summaryLines(query('sql'), COMPANY)[0], /AI/);
  assert.match(summaryLines(coding('debugging', { aiAssistant: true }), COMPANY).join(' '), /AI assistant is on/);
  assert.match(summaryLines(coding('debugging'), COMPANY).join(' '), /AI assistant is off/);
  const jargon = /stdin|stdout|sandbox|schema|enum|grading mode|architecture/i;
  for (const kind of ['algorithm', 'debugging', 'code_review']) assert.doesNotMatch(summaryLines(coding(kind), COMPANY).join(' '), jargon);
});

test('the preview holds nothing a student would not see', () => {
  const preview = previewOf(coding('debugging'));
  assert.deepEqual(preview.testCases, [{ input: '1 2', expectedOutput: '3' }], 'no hidden test');
  assert.doesNotMatch(JSON.stringify(preview), /referenceSolution|print\(1\)/, 'no reference solution');
  assert.equal(preview.starterCode.python, 'print(0)');
  assert.doesNotMatch(JSON.stringify(previewOf(query('sql'))), /SELECT/, 'no reference query');
});

test('the form offers templates only through the list of available ones', () => {
  const form = readFileSync(path.join(ROOT, 'components/posting/post-problem-form.tsx'), 'utf8');
  assert.match(form, /availableTemplates\(/);
  assert.doesNotMatch(form, /TEMPLATE_KINDS|disabledReason/);
  assert.match(form, /template\.aiAssistedOption &&/, 'the assistant switch is drawn only for a template that allows it');
});

test('a second language ticked on a coding draft does not follow it to data science', () => {
  const coding = { ...chooseTemplate(newDraft(), 'algorithm'), language: 'python', otherLanguages: ['java'] };
  assert.deepEqual(chooseTemplate(coding, 'data_science').otherLanguages, []);
});
