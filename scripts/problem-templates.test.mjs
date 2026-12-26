import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CHALLENGE_LANGUAGES } from '../lib/challengeLanguages.ts';
import {
  aiAssistedAllowed,
  availableTemplates,
  PROBLEM_TEMPLATES,
  resolveCreateTemplate,
  startingCodeProblem,
  TEMPLATE_KINDS,
  templateOf,
} from '../lib/problemTemplates.ts';

test('the registry holds the ten kinds, each fully described', () => {
  assert.deepEqual([...TEMPLATE_KINDS], ['algorithm', 'sql', 'mongo', 'debugging', 'code_review', 'project_task', 'data_science', 'devops', 'multiple_choice', 'written']);
  for (const kind of TEMPLATE_KINDS) {
    const template = PROBLEM_TEMPLATES[kind];
    assert.equal(template.kind, kind);
    assert.ok(template.label && template.summary, `${kind} needs words a company can read`);
    assert.equal(typeof template.aiAssistedOption, 'boolean');
    assert.equal(typeof template.seededVariants, 'boolean');
    assert.ok(Number.isInteger(template.defaultAttempts) && template.defaultAttempts >= 1);
    assert.equal(template.enabled, template.disabledReason === null, `${kind}: a disabled template says why, an enabled one has nothing to explain`);
  }
});

test('only templates the sandbox can grade today are offered', () => {
  assert.deepEqual(availableTemplates().map((template) => template.kind), ['algorithm', 'sql', 'mongo', 'debugging', 'code_review', 'multiple_choice', 'written']);
  for (const kind of ['project_task', 'data_science', 'devops']) {
    assert.equal(PROBLEM_TEMPLATES[kind].enabled, false);
    assert.ok(PROBLEM_TEMPLATES[kind].disabledReason.length > 20);
  }
});

test('a pilot mentor is offered the templates the pilot lets them create', () => {
  assert.deepEqual(availableTemplates({ codingOnly: true }).map((template) => template.kind), ['algorithm', 'debugging', 'code_review']);
});

test('an algorithm challenge may use every sandbox language', () => {
  assert.deepEqual(PROBLEM_TEMPLATES.algorithm.languages, [...CHALLENGE_LANGUAGES]);
});

test('the AI-assisted option exists for debugging, code review and project tasks only', () => {
  assert.deepEqual(TEMPLATE_KINDS.filter((kind) => PROBLEM_TEMPLATES[kind].aiAssistedOption), ['debugging', 'code_review', 'project_task']);
});

test('a challenge from before templates is treated as an algorithm, SQL or MongoDB one', () => {
  assert.equal(templateOf({ problemFormat: 'coding' }).kind, 'algorithm');
  assert.equal(templateOf({ dbType: 'sql' }).kind, 'sql');
  assert.equal(templateOf({ dbType: 'mongodb' }).kind, 'mongo');
  assert.equal(templateOf({ problemFormat: 'open_ended' }), null);
  assert.equal(templateOf({ problemFormat: 'coding', templateKind: 'debugging' }).kind, 'debugging');
  assert.equal(aiAssistedAllowed({ problemFormat: 'coding' }), false);
  assert.equal(aiAssistedAllowed({ problemFormat: 'coding', templateKind: 'code_review' }), true);
  assert.equal(aiAssistedAllowed({ problemFormat: 'coding', templateKind: 'project_task' }), false, 'a disabled template allows nothing');
});

for (const [family, templateKind] of [['coding', 'algorithm'], ['coding', undefined], ['sql', 'sql'], ['sql', undefined], ['mongodb', 'mongo'], ['mongodb', undefined], ['open_ended', undefined]]) {
  test(`creating a ${family} challenge (${templateKind ?? 'no template'}) with the AI assistant on is refused`, () => {
    const result = resolveCreateTemplate({ templateKind, aiRound: { enabled: true } }, family);
    assert.equal(result.ok, false);
    assert.equal(result.body.code, 'AI_ROUND_NOT_ALLOWED');
  });
}

test('debugging and code review keep the AI assistant off unless it is asked for', () => {
  for (const templateKind of ['debugging', 'code_review']) {
    assert.deepEqual(resolveCreateTemplate({ templateKind }, 'coding').aiRound, { enabled: false });
    assert.deepEqual(resolveCreateTemplate({ templateKind, aiRound: { enabled: true } }, 'coding').aiRound, { enabled: true });
  }
});

test('a disabled, unknown or mismatched template cannot be created', () => {
  for (const templateKind of ['project_task', 'data_science', 'devops']) {
    assert.equal(resolveCreateTemplate({ templateKind }, 'coding').body.code, 'TEMPLATE_UNAVAILABLE');
  }
  assert.equal(resolveCreateTemplate({ templateKind: 'mcq' }, 'coding').ok, false);
  assert.equal(resolveCreateTemplate({ templateKind: 'sql' }, 'coding').ok, false, 'a SQL template has no code tests');
  assert.equal(resolveCreateTemplate({ templateKind: 'algorithm' }, 'sql').ok, false);
  assert.equal(resolveCreateTemplate({ aiRound: 'yes' }, 'coding').ok, false);
});

const draft = (overrides = {}) => ({
  enabledLanguages: ['python'],
  gradingMode: 'stdin_stdout',
  starterCode: { python: 'print(1)' },
  testCases: [{ input: 'a', expectedOutput: 'b', hidden: false }, { input: 'c', expectedOutput: 'd', hidden: true }],
  ...overrides,
});

test('a debugging challenge needs the code to fix, one language and a hidden test', () => {
  const debugging = PROBLEM_TEMPLATES.debugging;
  assert.equal(startingCodeProblem(debugging, draft()), null);
  assert.match(startingCodeProblem(debugging, draft({ starterCode: { python: '  ' } })), /code/i);
  assert.match(startingCodeProblem(debugging, draft({ enabledLanguages: ['python', 'java'] })), /one language/i);
  assert.match(startingCodeProblem(debugging, draft({ gradingMode: 'function_signature' })), /input and output/i);
  assert.match(startingCodeProblem(debugging, draft({ testCases: [{ input: 'a', expectedOutput: 'b', hidden: false }] })), /hidden/i);
  assert.match(startingCodeProblem(debugging, draft({ stages: [{}] })), /stages/i);
  assert.equal(startingCodeProblem(PROBLEM_TEMPLATES.algorithm, draft({ starterCode: undefined })), null, 'an algorithm challenge needs none of this');
});
