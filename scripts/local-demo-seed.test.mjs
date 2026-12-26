/**
 * What the local demo seeds. The app itself verifies each reference solution in
 * the sandbox when the demo posts it; here the posting form's own rules are
 * asked whether each draft is complete.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';

import { availableTemplates, PROBLEM_TEMPLATES } from '../lib/problemTemplates.ts';
import { buildCreateRequest, detailsProblem, scheduleProblem } from '../lib/postingForm.ts';
import { DEMO_CHALLENGES, demoDrafts } from './demo/challenges.mjs';

const drafts = demoDrafts(path.resolve('.'));

describe('the demo challenges', () => {
  test('are one of each kind a company can post', () => {
    assert.deepEqual(drafts.map((draft) => draft.kind).sort(), availableTemplates().map((template) => template.kind).sort());
    assert.equal(DEMO_CHALLENGES.length, drafts.length);
  });

  test('each pass the posting form, ready to publish', () => {
    for (const draft of drafts) {
      assert.equal(detailsProblem(draft, true), null, draft.title);
      assert.equal(scheduleProblem(draft, { isMentor: false }), null, draft.title);
      assert.equal(buildCreateRequest(draft, { isMentor: false }).body.closesAt, undefined, 'the demo must not expire');
    }
  });

  test('keep every test of their pilot problem, the one that expects no output included', () => {
    const coding = drafts.filter(({ kind }) => PROBLEM_TEMPLATES[kind].family === 'coding');
    assert.ok(coding.some((draft) => draft.tests.some((testCase) => testCase.expectedOutput === '')));
    for (const draft of coding) {
      assert.ok(draft.tests.some((testCase) => testCase.hidden), draft.title);
    }
  });

  test('broken programs differ from the solution that fixes them', () => {
    for (const draft of drafts.filter(({ kind }) => kind === 'debugging' || kind === 'code_review')) {
      assert.ok(draft.starterCode.trim(), draft.title);
      assert.notEqual(draft.starterCode, draft.referenceSolution, draft.title);
    }
  });
});
