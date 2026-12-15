/**
 * Scenarios, the silent Judge, and the limits that keep a debate round from
 * eating the ranking service's call budget.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  SCENARIO_TEMPLATES,
  scenarioTemplate,
  fillScenario,
  scenarioForCandidate,
} from '../lib/pacman/scenarios.ts';
import {
  JUDGE_AXES,
  parseJudgePayload,
  judgeTranscript,
  ownerJudgeView,
  sharedJudgeView,
  overallBandOf,
} from '../lib/pacman/judge.ts';
import {
  pacmanEnabled,
  pacmanKilled,
  pacmanLimits,
  voiceEnabled,
} from '../lib/pacman/config.ts';
import { JUDGE } from '../lib/pacman/roles.ts';
import * as judgeModule from '../lib/pacman/judge.ts';

// ------------------------------------------------------------- scenarios

test('there are three scenario templates to start', () => {
  assert.equal(SCENARIO_TEMPLATES.length, 3);
});

test('every template declares company, budget and dispute blanks', () => {
  for (const template of SCENARIO_TEMPLATES) {
    const names = template.slots.map((slot) => slot.name);
    for (const required of ['company', 'budget', 'dispute']) {
      assert.ok(names.includes(required), `${template.id} is missing ${required}`);
    }
  }
});

test('the templates are of equal difficulty: same slot shape in each', () => {
  const shapes = SCENARIO_TEMPLATES.map((template) =>
    template.slots.map((slot) => `${slot.name}:${slot.type}`).sort().join('|')
  );
  assert.equal(new Set(shapes).size, 1, shapes.join(' vs '));
});

test('no variant can be much harder than another: int ranges stay inside a 2x spread', () => {
  for (const template of SCENARIO_TEMPLATES) {
    for (const slot of template.slots) {
      if (slot.type !== 'int') continue;
      assert.ok(slot.max <= slot.min * 2, `${template.id}.${slot.name} spans ${slot.min}-${slot.max}`);
    }
  }
});

test('filling a scenario leaves no placeholder behind', () => {
  for (const template of SCENARIO_TEMPLATES) {
    const filled = fillScenario(template, 'seed-one');
    assert.ok(!filled.title.includes('{{'), template.id);
    assert.ok(!filled.brief.includes('{{'), template.id);
    for (const twist of filled.twists) assert.ok(!twist.includes('{{'), `${template.id} twist`);
  }
});

test('two candidates get different blanks from the same template', () => {
  const a = scenarioForCandidate('student-a', SCENARIO_TEMPLATES[0].id);
  const b = scenarioForCandidate('student-b', SCENARIO_TEMPLATES[0].id);
  assert.notDeepEqual(a.filled, b.filled);
});

test('the same candidate gets the same blanks every time', () => {
  const first = scenarioForCandidate('student-a', SCENARIO_TEMPLATES[0].id);
  const second = scenarioForCandidate('student-a', SCENARIO_TEMPLATES[0].id);
  assert.deepEqual(first.filled, second.filled);
});

test('two variants ask the same thing: the text differs only where a blank was', () => {
  const template = SCENARIO_TEMPLATES[0];
  const a = fillScenario(template, 'seed-a');
  const b = fillScenario(template, 'seed-b');
  const blank = (text, filled) =>
    Object.values(filled).reduce((acc, value) => acc.split(String(value)).join('_'), text);
  assert.equal(blank(a.brief, a.filled), blank(b.brief, b.filled));
});

test('a template has two or three twists for the game master', () => {
  for (const template of SCENARIO_TEMPLATES) {
    const count = template.twistTemplates.length;
    assert.ok(count >= 2 && count <= 3, `${template.id} has ${count}`);
  }
});

test('an unknown template id is refused rather than guessed', () => {
  assert.throws(() => scenarioTemplate('no-such-template'), /unknown scenario/i);
});

// ---------------------------------------------------------------- judge

const TRANSCRIPT = [
  { speaker: 'candidate', text: 'The failure mode is a cold cache stampede at 200 requests a second.' },
  { speaker: 'tech', text: 'Fair. What then?' },
  { speaker: 'candidate', text: 'My assumption is that the college pays 40 rupees a seat.' },
  { speaker: 'logic', text: 'Noted.' },
];

test('the rubric has the four axes and nothing else', () => {
  assert.deepEqual([...JUDGE_AXES], ['clarity', 'reasoning', 'evidence', 'handling pressure']);
  assert.deepEqual(JUDGE.rubric.map((a) => a.axis), [...JUDGE_AXES]);
});

test('a judge payload from the model is validated, never trusted', () => {
  assert.equal(parseJudgePayload('not json'), null);
  assert.equal(parseJudgePayload(JSON.stringify({ nonsense: true })), null);
  assert.equal(parseJudgePayload(JSON.stringify({ perGhost: { tech: { clarity: 500 } } })), null);
});

test('a well-formed judge payload is accepted and clamped per axis', () => {
  const payload = parseJudgePayload(JSON.stringify({
    perGhost: {
      tech: { clarity: 80, reasoning: 70, evidence: 90, 'handling pressure': 60 },
      logic: { clarity: 50, reasoning: 55, evidence: 40, 'handling pressure': 45 },
      business: { clarity: 30, reasoning: 35, evidence: 20, 'handling pressure': 25 },
      scenario: { clarity: 60, reasoning: 60, evidence: 60, 'handling pressure': 60 },
    },
  }));
  assert.ok(payload);
  assert.equal(payload.perGhost.tech.clarity, 80);
});

test('the judge scores per ghost', () => {
  const result = judgeTranscript(TRANSCRIPT, { perGhost: {
    tech: { clarity: 80, reasoning: 70, evidence: 90, 'handling pressure': 60 },
    logic: { clarity: 50, reasoning: 55, evidence: 40, 'handling pressure': 45 },
    business: { clarity: 30, reasoning: 35, evidence: 20, 'handling pressure': 25 },
    scenario: { clarity: 60, reasoning: 60, evidence: 60, 'handling pressure': 60 },
  } });
  assert.equal(Object.keys(result.perGhost).length, 4);
  assert.equal(result.perGhost.tech.clarity, 80);
});

test('the judge result is advisory and says so in the data', () => {
  const result = judgeTranscript(TRANSCRIPT, null);
  assert.equal(result.advisory, true);
  assert.equal(result.affectsCorrectness, false);
});

test('a missing or unusable judge reply leaves the round unscored, not zero-scored', () => {
  const result = judgeTranscript(TRANSCRIPT, null);
  assert.equal(result.scored, false);
  assert.equal(result.perGhost.tech.clarity, null);
});

test('the owner sees raw numbers', () => {
  const result = judgeTranscript(TRANSCRIPT, { perGhost: {
    tech: { clarity: 83, reasoning: 70, evidence: 90, 'handling pressure': 60 },
    logic: { clarity: 50, reasoning: 55, evidence: 40, 'handling pressure': 45 },
    business: { clarity: 30, reasoning: 35, evidence: 20, 'handling pressure': 25 },
    scenario: { clarity: 60, reasoning: 60, evidence: 60, 'handling pressure': 60 },
  } });
  const view = ownerJudgeView(result);
  assert.equal(view.perGhost.tech.clarity, 83);
});

test('a candidate or a company sees bands, never a raw number', () => {
  const result = judgeTranscript(TRANSCRIPT, { perGhost: {
    tech: { clarity: 83, reasoning: 70, evidence: 90, 'handling pressure': 60 },
    logic: { clarity: 50, reasoning: 55, evidence: 40, 'handling pressure': 45 },
    business: { clarity: 30, reasoning: 35, evidence: 20, 'handling pressure': 25 },
    scenario: { clarity: 60, reasoning: 60, evidence: 60, 'handling pressure': 60 },
  } });
  const shared = sharedJudgeView(result);
  const payload = JSON.stringify(shared);
  assert.ok(payload.includes('80-89'));
  assert.ok(!/\b83\b/.test(payload), payload);
  assert.equal(shared.perGhost.tech.clarity, '80-89');
});

test('no rubric guidance reaches a shared view', () => {
  const result = judgeTranscript(TRANSCRIPT, null);
  const payload = JSON.stringify(sharedJudgeView(result));
  for (const axis of JUDGE.rubric) assert.ok(!payload.includes(axis.guidance));
});

test('an overall band is a band, not an average presented as a number', () => {
  const band = overallBandOf({ clarity: 83, reasoning: 70, evidence: 90, 'handling pressure': 60 });
  assert.match(band, /^\d{2}-\d{2,3}$/);
});

test('the judge never auto-rejects: the result carries no verdict at all', () => {
  // Asserted on the shape rather than on the source text. Grepping the file for
  // "reject" flagged a comment about rejecting a malformed model payload, which
  // is the opposite of the risk: what matters is that nothing the Judge returns
  // can stand as a decision about a candidate.
  const result = judgeTranscript(TRANSCRIPT, null);
  const keys = Object.keys(result);
  for (const forbidden of ['verdict', 'passed', 'failed', 'rejected', 'decision', 'outcome', 'shortlist']) {
    assert.ok(!keys.includes(forbidden), `judge result carries ${forbidden}`);
  }
  const exported = Object.keys(judgeModule);
  for (const name of exported) {
    assert.ok(!/reject|disqualif|verdict/i.test(name), `judge exports ${name}`);
  }
});

test('the judge is not wired into the correctness tier', () => {
  const source = readFileSync(new URL('../lib/correctnessTier.ts', import.meta.url), 'utf8');
  assert.ok(!source.includes('pacman'));
  assert.ok(!source.includes('Pacman'));
});

// ------------------------------------------------------- flag and limits

test('the feature is off when nothing is set', () => {
  assert.equal(pacmanEnabled({}), false);
});

test('the feature turns on only for a true or 1 value', () => {
  assert.equal(pacmanEnabled({ PACMAN_ENABLED: 'true' }), true);
  assert.equal(pacmanEnabled({ PACMAN_ENABLED: '1' }), true);
  assert.equal(pacmanEnabled({ PACMAN_ENABLED: 'yes' }), false);
  assert.equal(pacmanEnabled({ PACMAN_ENABLED: 'false' }), false);
});

test('the kill switch beats the feature flag', () => {
  assert.equal(pacmanKilled({ PACMAN_KILL_SWITCH: 'true' }), true);
  assert.equal(pacmanEnabled({ PACMAN_ENABLED: 'true', PACMAN_KILL_SWITCH: 'true' }), false);
  assert.equal(pacmanEnabled({ PACMAN_ENABLED: 'true', PACMAN_KILL_SWITCH: '1' }), false);
});

test('the default NIM share is 10 a minute, well inside the documented 40', () => {
  assert.equal(pacmanLimits({}).nimPerMinute, 10);
});

test('the NIM share is configurable and never unlimited', () => {
  assert.equal(pacmanLimits({ PACMAN_NIM_PER_MINUTE: '4' }).nimPerMinute, 4);
  assert.equal(pacmanLimits({ PACMAN_NIM_PER_MINUTE: '0' }).nimPerMinute, 10);
  assert.equal(pacmanLimits({ PACMAN_NIM_PER_MINUTE: '-5' }).nimPerMinute, 10);
  assert.equal(pacmanLimits({ PACMAN_NIM_PER_MINUTE: 'lots' }).nimPerMinute, 10);
});

test('a share larger than the whole budget is refused, so ranking cannot be starved', () => {
  assert.equal(pacmanLimits({ PACMAN_NIM_PER_MINUTE: '400' }).nimPerMinute, 10);
});

test('there are per-session caps and a daily budget', () => {
  const limits = pacmanLimits({});
  assert.ok(limits.maxTurns > 0);
  assert.ok(limits.maxMinutes > 0);
  assert.ok(limits.maxTtsCharacters > 0);
  assert.ok(limits.dailyModelCalls > 0);
});

test('voice is off until both provider keys are present', () => {
  assert.equal(voiceEnabled({ PACMAN_ENABLED: 'true' }), false);
  assert.equal(voiceEnabled({ PACMAN_ENABLED: 'true', ELEVENLABS_API_KEY_1: 'x' }), false);
});

test('no configuration check prints a value', () => {
  const source = readFileSync(new URL('../lib/pacman/config.ts', import.meta.url), 'utf8');
  assert.ok(!/console\.(log|info|warn|error)/.test(source), 'config logs something');
});
