import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import AiRound from '../models/aiRound.ts';
import { ASSISTANT_MAX_LOGGED_PER_ROUND, ASSISTANT_MAX_PROMPTS_PER_ROUND, assistantRefusal, countedPrompts } from '../lib/aiRound.ts';

for (const name of ['MONGODB_URI', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD', 'RANKING_SERVICE_SECRET']) {
  process.env[name] ??= name === 'MONGODB_URI' ? 'mongodb://127.0.0.1:1/test' : name === 'NEO4J_URI' ? 'bolt://127.0.0.1:1' : 'test-only';
}
const { askAssistant } = await import('../lib/aiRoundStore.ts');
const { AssistantUnavailableError } = await import('../lib/nimClient.ts');

/**
 * Every question that reaches the assistant is in the owner's log: answered,
 * failed, or answered after the student had already left the stage.
 */

const STUDENT = '507f1f77bcf86cd799439012';
const PROBLEM = { _id: '507f1f77bcf86cd799439011', title: 'Fix it', description: 'Fix the bug.', testCases: [] };

/** One stored round, with the two queries askAssistant makes against it. */
function storeRound(context, round) {
  context.mock.method(AiRound, 'findOne', () => {
    const chain = { select: () => chain, lean: async () => structuredClone(round) };
    return chain;
  });
  context.mock.method(AiRound, 'updateOne', async (filter, change) => {
    if (filter.stage !== undefined && filter.stage !== round.stage) return { modifiedCount: 0 };
    round.prompts.push(change.$push.prompts);
    return { modifiedCount: 1 };
  });
  return round;
}

test('an answered question is logged as answered', async (context) => {
  const round = storeRound(context, { stage: 2, prompts: [] });
  const outcome = await askAssistant(PROBLEM, STUDENT, 'Why?', { ask: async () => 'Because.' });
  assert.equal(outcome.ok, true);
  assert.deepEqual(round.prompts.map(({ prompt, response, outcome: ended }) => [prompt, response, ended]), [['Why?', 'Because.', 'answered']]);
});

test('a question the assistant could not answer is logged as failed', async (context) => {
  const round = storeRound(context, { stage: 2, prompts: [] });
  const outcome = await askAssistant(PROBLEM, STUDENT, 'Why?', { ask: async () => { throw new AssistantUnavailableError('down'); } });
  assert.equal(outcome.ok, false);
  assert.deepEqual(round.prompts.map(({ stage, prompt, response, outcome: ended }) => [stage, prompt, response, ended]), [[2, 'Why?', '', 'failed']]);
});

test('an unexpected error is logged as failed and still thrown', async (context) => {
  const round = storeRound(context, { stage: 2, prompts: [] });
  await assert.rejects(askAssistant(PROBLEM, STUDENT, 'Why?', { ask: async () => { throw new TypeError('bug'); } }), TypeError);
  assert.equal(round.prompts[0].outcome, 'failed');
});

test('an answer that arrives after the student left the stage is logged but never shown to them', async (context) => {
  const round = storeRound(context, { stage: 2, prompts: [] });
  const outcome = await askAssistant(PROBLEM, STUDENT, 'Why?', { ask: async () => { round.stage = 3; return 'The secret answer.'; } });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.refusal.code, 'ASSISTANT_NOT_IN_THIS_STAGE');
  assert.deepEqual(round.prompts.map(({ stage, response, outcome: ended }) => [stage, response, ended]), [[2, 'The secret answer.', 'stage_changed']]);

  const { openStudentAiRound } = await import('../lib/aiRoundStore.ts');
  assert.doesNotMatch(JSON.stringify(await openStudentAiRound(PROBLEM._id, STUDENT)), /secret answer/);
});

test('a failed question does not use up one of the student\'s questions, but the log has an end', () => {
  const failed = Array.from({ length: ASSISTANT_MAX_PROMPTS_PER_ROUND }, () => ({ outcome: 'failed' }));
  assert.equal(countedPrompts([...failed, {}, { outcome: 'answered' }]), 2, 'an entry with no outcome is an old, answered one');
  assert.equal(assistantRefusal({ stage: 2, prompts: failed }), null);
  const full = Array.from({ length: ASSISTANT_MAX_LOGGED_PER_ROUND }, () => ({ outcome: 'failed' }));
  assert.equal(assistantRefusal({ stage: 2, prompts: full }).code, 'ASSISTANT_LIMIT_REACHED');
});

test('every place that shows the assistant shows it only when the challenge has it on', () => {
  for (const file of ['../app/challenge/[code]/page.tsx', '../components/pages/problem-statements.tsx']) {
    const source = readFileSync(new URL(file.replace('[', '%5B').replace(']', '%5D'), import.meta.url), 'utf8');
    const mounts = source.split('\n').filter((line) => line.includes('<AiRoundPanel'));
    assert.ok(mounts.length > 0, `${file} mounts the assistant`);
    for (const line of mounts) assert.match(line, /\.aiAssistant &&/, file);
  }
});
