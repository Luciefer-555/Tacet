import test from 'node:test';
import assert from 'node:assert/strict';

import {
  APPROVAL_REASON_MAX,
  approvalDecisionSchema,
  approvalEmail,
  effectiveApprovalStatus,
  statusesThatWouldChange,
  targetApprovalStatus,
} from '../lib/accountApproval.ts';

const mentorSchema = approvalDecisionSchema('mentor');
const companySchema = approvalDecisionSchema('company');

test('approve needs no reason', () => {
  assert.equal(mentorSchema.safeParse({ decision: 'approve' }).success, true);
  assert.equal(companySchema.safeParse({ decision: 'approve' }).success, true);
});

test('a rejection without a reason is refused', () => {
  for (const schema of [mentorSchema, companySchema]) {
    assert.equal(schema.safeParse({ decision: 'reject' }).success, false);
    assert.equal(schema.safeParse({ decision: 'reject', reason: '' }).success, false);
    assert.equal(schema.safeParse({ decision: 'reject', reason: '    ' }).success, false);
  }
});

test('a rejection reason is trimmed and kept', () => {
  const parsed = mentorSchema.safeParse({ decision: 'reject', reason: '  Not a faculty member at SVCE.  ' });
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.reason, 'Not a faculty member at SVCE.');
});

test('a reason longer than the limit is refused', () => {
  const long = 'x'.repeat(APPROVAL_REASON_MAX + 1);
  assert.equal(mentorSchema.safeParse({ decision: 'reject', reason: long }).success, false);
  assert.equal(mentorSchema.safeParse({ decision: 'reject', reason: 'x'.repeat(APPROVAL_REASON_MAX) }).success, true);
});

test('unknown fields are refused, so a client cannot smuggle a status or an admin id', () => {
  assert.equal(mentorSchema.safeParse({ decision: 'approve', approvedBy: '000000000000000000000001' }).success, false);
  assert.equal(mentorSchema.safeParse({ decision: 'approve', mentorApprovalStatus: 'approved' }).success, false);
});

test('revoke is a company decision only', () => {
  assert.equal(companySchema.safeParse({ decision: 'revoke' }).success, true);
  assert.equal(mentorSchema.safeParse({ decision: 'revoke' }).success, false);
  assert.equal(mentorSchema.safeParse({ decision: 'maybe' }).success, false);
});

test('each decision maps to one status', () => {
  assert.equal(targetApprovalStatus('approve'), 'approved');
  assert.equal(targetApprovalStatus('reject'), 'rejected');
  assert.equal(targetApprovalStatus('revoke'), 'pending');
});

test('a mentor with no status is a legacy approved mentor; a company with none is pending', () => {
  assert.equal(effectiveApprovalStatus('mentor', undefined), 'approved');
  assert.equal(effectiveApprovalStatus('company', undefined), 'pending');
  assert.equal(effectiveApprovalStatus('mentor', 'rejected'), 'rejected');
  assert.equal(effectiveApprovalStatus('company', 'approved'), 'approved');
});

test('only a status different from the target counts as a change, which makes approve idempotent', () => {
  assert.deepEqual(statusesThatWouldChange('mentor', 'approved'), { statuses: ['pending', 'rejected'], includeMissing: false });
  assert.deepEqual(statusesThatWouldChange('mentor', 'rejected'), { statuses: ['pending', 'approved'], includeMissing: true });
  assert.deepEqual(statusesThatWouldChange('company', 'approved'), { statuses: ['pending', 'rejected'], includeMissing: true });
  assert.deepEqual(statusesThatWouldChange('company', 'pending'), { statuses: ['approved', 'rejected'], includeMissing: false });
});

test('the approval email says what happened and where to go next', () => {
  const email = approvalEmail({ kind: 'mentor', decision: 'approve', appBaseUrl: 'https://tacet.example' });
  assert.match(email.subject, /approved/i);
  assert.match(email.body, /https:\/\/tacet\.example\/login/);
  assert.doesNotMatch(email.body, /reason/i);
});

test('the rejection email carries the admin reason verbatim', () => {
  const email = approvalEmail({
    kind: 'company', decision: 'reject', reason: 'We could not confirm the company domain.', appBaseUrl: 'https://tacet.example',
  });
  assert.match(email.subject, /not approved/i);
  assert.ok(email.body.includes('We could not confirm the company domain.'));
});

test('a revoked company is told its access is paused', () => {
  const email = approvalEmail({ kind: 'company', decision: 'revoke', appBaseUrl: 'https://tacet.example' });
  assert.match(email.subject, /paused/i);
});

test('the email names the TACET brand and never the legacy one', () => {
  for (const decision of ['approve', 'reject']) {
    const email = approvalEmail({ kind: 'mentor', decision, reason: 'r', appBaseUrl: 'https://tacet.example' });
    assert.match(email.subject, /Tacet/);
    assert.doesNotMatch(`${email.subject} ${email.body}`, /syncin|sebby/i);
  }
});
