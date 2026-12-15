/**
 * The transcript: who may read it, and what a company is not shown.
 *
 * A debate transcript is a harder privacy problem than a code submission. Code
 * rarely says who wrote it; a conversation does, constantly and by accident.
 * A candidate who opens with "Hi, I'm Asha from SVCE, final year" has put their
 * name, their college and their year into the record themselves, and no blind
 * rule applied to the surrounding row will take it out of the text.
 *
 * So the scrub is part of the company view and is tested like a security
 * control, not like formatting. It is deliberately blunt: it would rather
 * redact an ordinary sentence than let a name through, because a false redaction
 * costs a reviewer a little context and a missed one costs a candidate their
 * anonymity.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  scrubSelfIntroduction,
  candidateTranscriptView,
  companyTranscriptView,
  transcriptForPrint,
} from '../lib/pacman/transcript.ts';

const ROUND = {
  sessionId: 'abc123',
  status: 'ended',
  scenario: { title: 'The outage postmortem', filled: { company: 'Northwind', budget: '12' } },
  startedAt: '2026-12-14T09:00:00.000Z',
  turns: [
    { speaker: 'scenario', name: 'The Scenario ghost', text: 'You have 12 lakh and one quarter.', at: '2026-12-14T09:00:01.000Z' },
    { speaker: 'candidate', name: 'Candidate', text: 'Hi, I am Asha Ramanathan from SVCE. The failure mode is a cold cache stampede.', at: '2026-12-14T09:00:40.000Z' },
    { speaker: 'tech', name: 'The Tech ghost', text: 'Put a number on it.', at: '2026-12-14T09:00:55.000Z' },
  ],
};

// ------------------------------------------------------------- the scrub

test('a spoken name is removed', () => {
  const scrubbed = scrubSelfIntroduction('Hi, I am Asha Ramanathan from SVCE.');
  assert.ok(!scrubbed.includes('Asha Ramanathan'), scrubbed);
  assert.ok(!scrubbed.includes('SVCE'), scrubbed);
});

test('every way a candidate introduces themselves is covered', () => {
  const openings = [
    'My name is Priya Venkatesan and I study at SSN College.',
    "I'm Rahul, third year CSE at Anna University.",
    'This is Karthik Subramanian speaking.',
    'Myself Divya, from Easwari Engineering College.',
    'I am a final year student at Sri Venkateswara College of Engineering.',
  ];
  for (const opening of openings) {
    const scrubbed = scrubSelfIntroduction(opening);
    assert.ok(/\[removed\]/.test(scrubbed), `nothing removed from: ${opening}`);
  }
});

test('contact details go, in every shape a candidate types them', () => {
  const contacts = [
    'Reach me at asha.r@example.com',
    'My number is +91 98765 43210',
    'call 9876543210 any time',
    'github.com/asha-r has the code',
    'linkedin.com/in/asha-ramanathan',
    'my roll number is 2021CSE045',
  ];
  for (const contact of contacts) {
    const scrubbed = scrubSelfIntroduction(contact);
    assert.ok(/\[removed\]/.test(scrubbed), `nothing removed from: ${contact}`);
  }
});

test('the argument itself survives the scrub', () => {
  const scrubbed = scrubSelfIntroduction('The failure mode is a cold cache stampede at 200 requests a second.');
  assert.equal(scrubbed, 'The failure mode is a cold cache stampede at 200 requests a second.');
});

test('a number that is part of the argument is not mistaken for a phone number', () => {
  for (const text of ['we need 12 lakh', 'p99 went to 2400 ms', 'about 200 requests a second', '40000 rupees a quarter']) {
    assert.equal(scrubSelfIntroduction(text), text, text);
  }
});

test('the scrub is not defeated by spacing or punctuation', () => {
  for (const text of ['I  am   Asha  Ramanathan', 'I am "Asha Ramanathan"', 'i am asha ramanathan']) {
    assert.ok(/\[removed\]/.test(scrubSelfIntroduction(text)), text);
  }
});

test('a ghost is never scrubbed: it introduces nobody', () => {
  const view = companyTranscriptView(ROUND, { viewerRole: 'hiring_manager', rank: 2 });
  const ghost = view.turns.find((turn) => turn.speaker === 'tech');
  assert.equal(ghost.text, 'Put a number on it.');
});

// ----------------------------------------------------------- the two views

test("a candidate reads their own words as they said them", () => {
  const view = candidateTranscriptView(ROUND);
  const own = view.turns.find((turn) => turn.speaker === 'candidate');
  assert.ok(own.text.includes('Asha Ramanathan'), 'a candidate was scrubbed from their own transcript');
});

test('a company reads the same turn with the introduction gone', () => {
  const view = companyTranscriptView(ROUND, { viewerRole: 'hiring_manager', rank: 2 });
  const serialised = JSON.stringify(view);
  assert.ok(!serialised.includes('Asha Ramanathan'), 'a name reached a company');
  assert.ok(!serialised.includes('SVCE'), 'a college reached a company');
  assert.ok(serialised.includes('cold cache stampede'), 'the argument was lost with the name');
});

test('a company sees a positional label, not a candidate', () => {
  const view = companyTranscriptView(ROUND, { viewerRole: 'hiring_manager', rank: 2 });
  assert.equal(view.candidateLabel, 'Candidate #2');
});

test('both views are allowlists: a field added upstream does not leak', () => {
  const extended = { ...ROUND, secretField: 'must not travel', turns: ROUND.turns.map((t) => ({ ...t, hidden: 'no' })) };
  for (const view of [candidateTranscriptView(extended), companyTranscriptView(extended, { viewerRole: 'hiring_manager', rank: 1 })]) {
    const serialised = JSON.stringify(view);
    assert.ok(!serialised.includes('must not travel'));
    assert.ok(!serialised.includes('"hidden"'));
  }
});

// --------------------------------------------------------------- printing

test('the printable transcript carries a band and never a raw score', () => {
  const printable = transcriptForPrint(ROUND, { band: '80-89', scored: true });
  assert.equal(printable.band, '80-89');
  assert.ok(!/\b84\b|\b77\b/.test(JSON.stringify(printable)));
  assert.equal(printable.advisory, true);
});

test('an unscored round prints without inventing a band', () => {
  const printable = transcriptForPrint(ROUND, { band: null, scored: false });
  assert.equal(printable.band, null);
  assert.equal(printable.scored, false);
});

test('the printable transcript says plainly that the band decides nothing', () => {
  const printable = transcriptForPrint(ROUND, { band: '70-79', scored: true });
  assert.match(printable.note, /advisory|not a pass|does not decide/i);
});

test('the print page is print-to-PDF, with no PDF dependency', () => {
  // A PDF library would be a new dependency for something every browser does.
  const page = readFileSync(new URL('../app/pacman/transcript/page.tsx', import.meta.url), 'utf8');
  assert.ok(/window\.print\(\)/.test(page), 'the page offers no way to print');
  assert.ok(/@media print|print:/.test(page), 'the page has no print styling');
});

test('no PDF library was added for this', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  for (const banned of ['pdfkit', 'jspdf', 'puppeteer', 'playwright-chromium', 'html-pdf', 'pdf-lib']) {
    assert.ok(!(banned in deps), `${banned} was added as a dependency`);
  }
});

// --------------------------------------------------------- the route's gate

test('the transcript route is flagged, authenticated and scoped to the caller', () => {
  const source = readFileSync(new URL('../app/api/pacman/transcript/route.ts', import.meta.url), 'utf8');
  assert.ok(/pacmanEnabled\(process\.env\)/.test(source), 'not behind the flag');
  assert.ok(/requireAuth\(/.test(source), 'not authenticated');
  assert.ok(/session\.userId/.test(source), 'not scoped to the caller');
  assert.ok(!/companyTranscriptView/.test(source) || /viewerRole/.test(source), 'a company view without a viewer role');
});

test('the candidate transcript route never serves another candidate', () => {
  const source = readFileSync(new URL('../app/api/pacman/transcript/route.ts', import.meta.url), 'utf8');
  // No identifier in the request means nothing to point at someone else.
  assert.ok(!/searchParams\.get\(['"]studentId/.test(source), 'the route takes a student id from the client');
});

// ------------------------------------------ the company's reviewer surface

test('the reviewer detail view carries a scrubbed transcript, fetched once', () => {
  const source = readFileSync(new URL('../lib/reviewSubmissions.ts', import.meta.url), 'utf8');
  const detail = source.slice(source.indexOf('export async function getProblemSubmission'));
  const body = detail.slice(0, detail.indexOf('\nexport '));
  assert.ok(/pacmanTranscript/.test(body), 'the detail view carries no transcript');
  assert.ok(/companyTranscriptView/.test(body), 'the transcript is not the scrubbed view');
  assert.ok(!/candidateTranscriptView/.test(body), 'the detail view uses the unscrubbed view');
});

test('the reviewer list still fetches no transcript per row', () => {
  const source = readFileSync(new URL('../lib/reviewSubmissions.ts', import.meta.url), 'utf8');
  const list = source.slice(source.indexOf('export async function listProblemSubmissions'));
  const body = list.slice(0, list.indexOf('\nexport '));
  assert.ok(!/Transcript/.test(body), 'the list fetches a transcript per row');
});
