import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IDENTITY_FIELDS,
  blindCandidateLabel,
  isShortlisted,
  blindReviewRow,
  blindExportRow,
  blindStudentFields,
} from '../lib/blindReview.ts';
import { tierFeedback, TIER_FEEDBACK } from '../lib/tierFeedback.ts';

const ROW = {
  _id: 'sub-1',
  rank: 3,
  studentId: {
    _id: 'student-1',
    username: 'Asha Ramanathan',
    email: 'asha@student.example.edu',
    collegeName: 'Sri Venkateswara College of Engineering',
  },
  correctnessScore: 0.8,
  correctnessTier: 3,
  aiScore: 71,
  skillTags: ['python', 'data-modelling'],
  submittedAt: '2026-12-01T10:00:00Z',
};

// --------------------------------------------------------------- the label

test('a candidate is labelled by rank, not named', () => {
  assert.equal(blindCandidateLabel(3), 'Candidate #3');
  assert.equal(blindCandidateLabel(null), 'Candidate');
  assert.equal(blindCandidateLabel(undefined), 'Candidate');
});

// --------------------------------------------------------------- shortlist

test('a submission with no shortlist mark is not shortlisted', () => {
  assert.equal(isShortlisted({}), false);
  assert.equal(isShortlisted({ shortlistedAt: null }), false);
  assert.equal(isShortlisted({ shortlistedAt: undefined }), false);
});

test('a shortlist mark is a date, and anything else is not a shortlist', () => {
  assert.equal(isShortlisted({ shortlistedAt: new Date() }), true);
  assert.equal(isShortlisted({ shortlistedAt: '2026-12-01T10:00:00Z' }), true);
  assert.equal(isShortlisted({ shortlistedAt: true }), false);
  assert.equal(isShortlisted({ shortlistedAt: 'yes please' }), false);
});

// ------------------------------------------------------- the company's row

test('before shortlisting, a company gets the work and no identity', () => {
  const row = blindReviewRow(ROW, { viewerRole: 'hiring_manager' });

  assert.equal(row.candidateLabel, 'Candidate #3');
  assert.equal(row.shortlisted, false);
  // The work survives. That is the point of the screen.
  assert.equal(row.correctnessTier, 3);
  assert.deepEqual(row.skillTags, ['python', 'data-modelling']);

  const serialized = JSON.stringify(row);
  for (const needle of ['Asha', 'asha@student.example.edu', 'Sri Venkateswara', 'student-1']) {
    assert.ok(!serialized.includes(needle), `the row leaked ${needle}`);
  }
  for (const field of IDENTITY_FIELDS) {
    assert.ok(!(field in row), `${field} is present on an unshortlisted row`);
  }
  assert.equal(row.studentId, undefined, 'the student id itself is an identifier');
});

test('after shortlisting, the same company sees who it is', () => {
  const row = blindReviewRow({ ...ROW, shortlistedAt: new Date('2026-12-02T09:00:00Z') }, { viewerRole: 'hiring_manager' });

  assert.equal(row.shortlisted, true);
  assert.equal(row.name, 'Asha Ramanathan');
  assert.equal(row.email, 'asha@student.example.edu');
  assert.equal(row.collegeName, 'Sri Venkateswara College of Engineering');
  // The label stays, so the two views line up on screen.
  assert.equal(row.candidateLabel, 'Candidate #3');
});

test('a mentor is not blinded: their own college students are who they advise', () => {
  const row = blindReviewRow(ROW, { viewerRole: 'mentor' });
  assert.equal(row.name, 'Asha Ramanathan');
  assert.equal(row.shortlisted, false);
  // Their row keeps its original shape. The reviewer interface reads the
  // populated student, and dropping it blinded the mentor's own screen once.
  assert.equal(row.studentId?.username, 'Asha Ramanathan');
});

test('an admin is not blinded', () => {
  assert.equal(blindReviewRow(ROW, { viewerRole: 'admin' }).name, 'Asha Ramanathan');
});

test('an unknown viewer role is blinded, not trusted', () => {
  const row = blindReviewRow(ROW, { viewerRole: 'something_new' });
  assert.equal(row.name, undefined);
  assert.equal(row.candidateLabel, 'Candidate #3');
});

test('a row whose student failed to populate still reveals nothing', () => {
  const row = blindReviewRow({ ...ROW, studentId: null }, { viewerRole: 'hiring_manager' });
  assert.equal(row.name, undefined);
  assert.equal(row.candidateLabel, 'Candidate #3');
});

// ----------------------------------------------------------- the CSV export

test('the export blanks identity for everyone not shortlisted', () => {
  const blind = blindExportRow({ rank: 2, name: 'Asha Ramanathan', contact: 'asha@student.example.edu' },
    { viewerRole: 'hiring_manager', shortlisted: false });
  assert.equal(blind.name, 'Candidate #2');
  assert.equal(blind.contact, '');

  const revealed = blindExportRow({ rank: 2, name: 'Asha Ramanathan', contact: 'asha@student.example.edu' },
    { viewerRole: 'hiring_manager', shortlisted: true });
  assert.equal(revealed.name, 'Asha Ramanathan');
  assert.equal(revealed.contact, 'asha@student.example.edu');
});

test('a mentor export is untouched', () => {
  const row = { rank: 2, name: 'Asha Ramanathan', contact: 'asha@student.example.edu' };
  assert.deepEqual(blindExportRow(row, { viewerRole: 'mentor', shortlisted: false }), row);
});

// --------------------------------------------- what the query may even load

test('a company query asks the database for no identifying field at all', () => {
  // Defence in depth: the fields are not merely stripped on the way out, they
  // are never selected, so a future caller that forgets to strip has nothing.
  const fields = blindStudentFields('hiring_manager');
  for (const field of ['username', 'email', 'collegeName']) {
    assert.ok(!fields.includes(field), `a company query still selects ${field}`);
  }
  assert.ok(blindStudentFields('mentor').includes('username'));
  assert.ok(blindStudentFields('admin').includes('username'));
});

// -------------------------------------------------------- student feedback

test('a student is told what their tier means, with no score in it', () => {
  const feedback = tierFeedback(3);
  assert.equal(typeof feedback.headline, 'string');
  assert.ok(feedback.detail.length > 20, 'feedback a student cannot act on is not feedback');
  const text = `${feedback.headline} ${feedback.detail}`;
  assert.ok(!/\b\d{1,3}\s*\/\s*100\b|\bscore\b|\bAI\b|\bpanel\b/i.test(text), text);
});

test('every tier has its own feedback, and they differ', () => {
  const headlines = new Set();
  for (const tier of [0, 1, 2, 3, 4]) {
    const feedback = tierFeedback(tier);
    assert.equal(typeof feedback.headline, 'string', `tier ${tier} has no headline`);
    headlines.add(feedback.headline);
  }
  assert.equal(headlines.size, 5, 'two tiers say the same thing, so the feedback is not from the tier');
});

test('an unranked submission is told it is still being reviewed, not given a verdict', () => {
  const feedback = tierFeedback(null);
  assert.match(feedback.headline, /review|progress|waiting|not yet/i);
  assert.equal(feedback.tier, null);
});

test('the feedback never mentions a score, a number out of a hundred, or the panel', () => {
  for (const [name, entry] of Object.entries(TIER_FEEDBACK)) {
    const text = `${entry.headline} ${entry.detail}`;
    assert.ok(!/\bAI\b|\bpanel\b|\bscore\b|\b\d{2,3}\s*\/\s*100\b/i.test(text), `${name}: ${text}`);
    assert.match(entry.headline, /^[A-Z]/, `${name} headline is not a sentence`);
  }
});
