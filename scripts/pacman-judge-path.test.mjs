/**
 * Scoring a finished round: when it happens, once, and who sees what.
 *
 * The Judge runs out of band. It is slow by nature — 1,500 reasoning tokens
 * before it writes anything — so it must never sit inside the request that
 * takes a candidate's last turn. The end screen asks for a score and is told
 * to wait if one is not ready.
 *
 * Scoring once is the rule that needs the most care. A round can reach its end
 * from two concurrent turns, and a candidate can reload the end screen as many
 * times as they like, so "ended" is not a safe trigger on its own. The claim is
 * atomic: whoever wins a conditional update does the model call, and everyone
 * else reads the stored result.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { judgeTranscript, ownerJudgeView, sharedJudgeView, overallBandOf, parseJudgePayload, JUDGE_AXES } from '../lib/pacman/judge.ts';
import { candidateJudgeView, companyJudgeView } from '../lib/pacman/judgeViews.ts';
import { JUDGE } from '../lib/pacman/roles.ts';
import { pacmanCounts } from '../lib/pacman/metrics.ts';
import { GHOST_IDS } from '../lib/pacman/roles.ts';

const AXES = { clarity: 84, reasoning: 72, evidence: 61, 'handling pressure': 55 };
const SCORED = judgeTranscript([], {
  perGhost: Object.fromEntries(GHOST_IDS.map((id) => [id, AXES])),
});
const UNSCORED = judgeTranscript([], null);

// ------------------------------------------------------- the candidate's view

test('a candidate sees a band for the round and never a raw number', () => {
  const view = candidateJudgeView(SCORED);
  const serialised = JSON.stringify(view);
  for (const value of Object.values(AXES)) {
    assert.ok(!serialised.includes(String(value)), `raw score ${value} reached the candidate`);
  }
  assert.match(view.band, /^\d+-\d+$/);
});

test('a candidate is told the score decides nothing', () => {
  const view = candidateJudgeView(SCORED);
  assert.equal(view.advisory, true);
  assert.equal(view.affectsCorrectness, false);
});

test('a candidate never receives the rubric guidance', () => {
  const serialised = JSON.stringify(candidateJudgeView(SCORED));
  for (const axis of JUDGE.rubric) {
    assert.ok(!serialised.includes(axis.guidance), `guidance for ${axis.axis} reached the candidate`);
  }
});

test('an unscored round tells the candidate it is not ready rather than showing a zero', () => {
  const view = candidateJudgeView(UNSCORED);
  assert.equal(view.scored, false);
  assert.equal(view.band, null, 'an unscored round was given a band');
});

test('the candidate view is an allowlist: a field added upstream does not leak', () => {
  const view = candidateJudgeView({ ...SCORED, somethingAddedLater: 'secret' });
  assert.ok(!JSON.stringify(view).includes('secret'));
});

// --------------------------------------------------------- the company's view

test('a company sees bands per ghost and no raw numbers', () => {
  const view = companyJudgeView(SCORED, { viewerRole: 'hiring_manager', rank: 3 });
  const serialised = JSON.stringify(view);
  for (const value of Object.values(AXES)) {
    assert.ok(!serialised.includes(String(value)), `raw score ${value} reached a company`);
  }
  for (const id of GHOST_IDS) assert.ok(view.perGhost[id], `${id} missing`);
});

test('a company view carries no identity under blind rules', () => {
  const view = companyJudgeView(SCORED, {
    viewerRole: 'hiring_manager',
    rank: 3,
    candidate: { name: 'Asha Ramanathan', email: 'asha@example.com', collegeName: 'SVCE', studentId: 'S123' },
  });
  const serialised = JSON.stringify(view);
  for (const leak of ['Asha Ramanathan', 'asha@example.com', 'SVCE', 'S123']) {
    assert.ok(!serialised.includes(leak), `${leak} reached a blind company view`);
  }
  assert.match(view.candidateLabel, /candidate/i);
});

test('the owner keeps the raw numbers, because they own the calibration', () => {
  const view = ownerJudgeView(SCORED);
  assert.equal(view.perGhost.tech.clarity, 84);
});

test('the shared view of an unscored round has bands of null, not of zero', () => {
  const view = sharedJudgeView(UNSCORED);
  for (const axis of JUDGE_AXES) assert.equal(view.perGhost.tech[axis], null, axis);
});

test('a band is never a rejection: the view says so in its own fields', () => {
  for (const view of [candidateJudgeView(SCORED), companyJudgeView(SCORED, { viewerRole: 'hiring_manager', rank: 1 })]) {
    assert.equal(view.advisory, true);
    assert.equal(view.affectsCorrectness, false);
  }
});

test('overallBandOf is the band of the mean, not the best axis', () => {
  // Mean of the four is 68, so the band is 60-69 and not clarity's 80-89.
  assert.equal(overallBandOf(AXES), '60-69');
});

// ------------------------------------------------------- scoring exactly once

test('the store claims a round before calling the model, conditionally', () => {
  const source = readFileSync(new URL('../lib/pacmanJudgeStore.ts', import.meta.url), 'utf8');
  // Anchored on the call itself, not on the first mention of askNim, which is
  // its import at the top of the file.
  const claim = source.slice(0, source.indexOf('await askNim('));
  assert.ok(claim.length > 400, 'the model call could not be located');
  // The claim has to be a conditional write whose filter excludes an already
  // claimed round: that is the only thing that makes two concurrent ends score
  // once. A read-then-write would let both reads see "unclaimed".
  assert.ok(/updateOne|findOneAndUpdate/.test(claim), 'nothing is claimed before the model call');
  assert.ok(/judgeClaimedAt:\s*null/.test(claim), 'the claim does not exclude an already claimed round');
  assert.ok(/modifiedCount|matchedCount/.test(claim), 'the claim does not check whether it won');
});

test('a round is only scored once it has ended', () => {
  const source = readFileSync(new URL('../lib/pacmanJudgeStore.ts', import.meta.url), 'utf8');
  assert.ok(/status:\s*'ended'/.test(source), 'an active round can be scored');
});

test('the model call uses the judge budget and the long timeout', () => {
  const source = readFileSync(new URL('../lib/pacmanJudgeStore.ts', import.meta.url), 'utf8');
  assert.ok(/maxTokens:\s*JUDGE_MAX_TOKENS/.test(source), 'the judge call keeps the short token budget');
  assert.ok(/timeoutMs:\s*JUDGE_TIMEOUT_MS/.test(source), 'the judge call keeps the candidate-facing timeout');
});

test('a failed judge call releases the claim, so the round is not stuck unscored', () => {
  const source = readFileSync(new URL('../lib/pacmanJudgeStore.ts', import.meta.url), 'utf8');
  assert.ok(/judgeClaimedAt:\s*null/.test(source.slice(source.indexOf('catch'))), 'a failure leaves the claim set forever');
});

test('the stored judge stays select: false', () => {
  const source = readFileSync(new URL('../models/pacmanSession.ts', import.meta.url), 'utf8');
  const judge = source.slice(source.indexOf('judge:'), source.indexOf('judge:') + 320);
  assert.ok(/select:\s*false/.test(judge), 'the judge result is readable by default');
});

// ---------------------------------------------------------- instrumentation

test('instrumentation counts judged rounds, and counts only', () => {
  const counts = pacmanCounts([
    { status: 'ended', endedReason: 'complete', injectionAttempts: 0, judged: true },
    { status: 'ended', endedReason: 'complete', injectionAttempts: 0, judged: false },
    { status: 'active', endedReason: null, injectionAttempts: 0, judged: false },
  ]);
  assert.equal(counts.completed, 2);
  assert.equal(counts.judged, 1);
  // A number is a count. Nothing in here is a score or a transcript.
  for (const value of Object.values(counts)) assert.equal(typeof value, 'number');
});

test('the metrics row carries no band and no axis', () => {
  const source = readFileSync(new URL('../lib/pilotMetricsStore.ts', import.meta.url), 'utf8');
  const block = source.slice(source.indexOf('PacmanSession.aggregate'));
  // The projection itself, with comments stripped: a comment saying "no band"
  // is not the property under test, and the first version of this test was
  // satisfied by its own prose.
  const project = block.slice(0, block.indexOf(']),'))
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  for (const leak of ['perGhost', 'clarity', 'band', 'reasoning', 'evidence']) {
    assert.ok(!project.includes(leak), `instrumentation projects ${leak} out of the round`);
  }
  // `judge.scored` is a boolean about whether scoring happened, not the score.
  assert.ok(project.includes('judge.scored'), 'the judged flag is not projected');
});

// ----------------------------------------------------------- the route's gate

test('the judge route is behind the flag, authenticated and student-scoped', () => {
  const source = readFileSync(new URL('../app/api/pacman/judge/route.ts', import.meta.url), 'utf8');
  assert.ok(/pacmanEnabled\(process\.env\)/.test(source), 'the route is not behind the flag');
  assert.ok(/requireAuth\(\['student'\]\)/.test(source), 'the route is not role-scoped');
  assert.ok(/session\.userId/.test(source), 'the route does not scope to the caller');
  assert.ok(!/req\.(json|body)\b/.test(source) || /readJson/.test(source), 'the route reads a body without readJson');
});

test('the route never returns the owner view to a candidate', () => {
  const source = readFileSync(new URL('../app/api/pacman/judge/route.ts', import.meta.url), 'utf8');
  assert.ok(!/ownerJudgeView/.test(source), 'the candidate route can return raw scores');
});

test('a judge payload missing an axis is rejected whole, not scored around', () => {
  const partial = { clarity: 80, reasoning: 70, evidence: 60 };
  const parsed = parseJudgePayload(JSON.stringify({
    perGhost: { tech: partial, logic: partial, business: partial, scenario: partial },
  }));
  assert.equal(parsed, null);
});

// -------------------------------------------- the band in the company's view

test('the company surface attaches the band with one query, not one per row', () => {
  const source = readFileSync(new URL('../lib/reviewSubmissions.ts', import.meta.url), 'utf8');
  const detail = source.slice(source.indexOf('export async function getProblemSubmission'));
  const body = detail.slice(0, detail.indexOf('\nexport '));
  assert.ok(/pacmanJudge/.test(body), 'the detail view does not carry a debate band');
  // A lookup inside a map over submissions would be one query per candidate,
  // which is the thing the performance rule in AGENTS.md forbids.
  assert.ok(!/\.map\([^)]*await/.test(body), 'the band is fetched inside a loop');
});

test('the list view does not fetch a band per row', () => {
  const source = readFileSync(new URL('../lib/reviewSubmissions.ts', import.meta.url), 'utf8');
  const list = source.slice(source.indexOf('export async function listProblemSubmissions'));
  const body = list.slice(0, list.indexOf('\nexport '));
  assert.ok(!/storedJudge|pacmanJudgeFor/.test(body), 'the list does a judge lookup per row');
});

test('the band attached for a company is a band, never a raw axis', async () => {
  const { companyJudgeView } = await import('../lib/pacman/judgeViews.ts');
  const view = companyJudgeView(SCORED, { viewerRole: 'hiring_manager', rank: null });
  const serialised = JSON.stringify(view);
  assert.ok(!/\b84\b|\b72\b|\b61\b|\b55\b/.test(serialised), serialised.slice(0, 200));
  assert.equal(view.candidateLabel, 'Candidate');
});
