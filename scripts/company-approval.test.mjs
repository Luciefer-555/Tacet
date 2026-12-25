import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  companyApprovalOf,
  isCompanyApproved,
  companyApprovalRefusal,
  COMPANY_APPROVAL_STATUSES,
} from '../lib/companyApproval.ts';

test('a hiring manager with no recorded status is not approved', () => {
  // Default deny. A company that was never reviewed has not been approved,
  // and a missing field is exactly that case.
  assert.equal(companyApprovalOf({ role: 'hiring_manager' }), 'pending');
  assert.equal(isCompanyApproved({ role: 'hiring_manager' }), false);
});

test('approval counts only once the email is verified', () => {
  // Both halves, in either order: an admin may approve before the link is opened.
  for (const emailVerified of [undefined, false, null, 'true']) {
    const subject = { role: 'hiring_manager', companyApprovalStatus: 'approved', emailVerified };
    assert.equal(isCompanyApproved(subject), false, String(emailVerified));
    const refusal = companyApprovalRefusal(subject);
    assert.equal(refusal.status, 403);
    assert.equal(refusal.code, 'COMPANY_EMAIL_UNVERIFIED');
    assert.match(refusal.message, /verify/i);
  }
  assert.equal(companyApprovalRefusal({ role: 'hiring_manager', companyApprovalStatus: 'pending' }).code, 'COMPANY_EMAIL_UNVERIFIED');
});

test('only an approved company is approved', () => {
  assert.equal(isCompanyApproved({ role: 'hiring_manager', companyApprovalStatus: 'approved', emailVerified: true }), true);
  assert.equal(isCompanyApproved({ role: 'hiring_manager', companyApprovalStatus: 'pending' }), false);
  assert.equal(isCompanyApproved({ role: 'hiring_manager', companyApprovalStatus: 'rejected' }), false);
});

test('an unrecognised status is not approved', () => {
  assert.equal(isCompanyApproved({ role: 'hiring_manager', companyApprovalStatus: 'APPROVED' }), false);
  assert.equal(isCompanyApproved({ role: 'hiring_manager', companyApprovalStatus: 'yes' }), false);
  assert.equal(isCompanyApproved({ role: 'hiring_manager', companyApprovalStatus: true }), false);
});

test('the gate applies to hiring managers and to nobody else', () => {
  for (const role of ['student', 'mentor', 'admin']) {
    assert.equal(isCompanyApproved({ role }), true, `${role} must not be gated by company approval`);
    assert.equal(companyApprovalRefusal({ role }), null);
  }
});

test('a pending company is refused with a status an interface can act on', () => {
  const refusal = companyApprovalRefusal({ role: 'hiring_manager', companyApprovalStatus: 'pending', emailVerified: true });
  assert.equal(refusal.status, 403);
  assert.equal(refusal.code, 'COMPANY_APPROVAL_PENDING');
  assert.match(refusal.message, /approval|approved|review/i);
  // The refusal says nothing about what was asked for, so it cannot confirm
  // that a guessed submission or problem id exists.
  assert.ok(!/submission|problem|student/i.test(refusal.message), refusal.message);
});

test('a rejected company is told it was rejected, not left waiting', () => {
  const refusal = companyApprovalRefusal({ role: 'hiring_manager', companyApprovalStatus: 'rejected' });
  assert.equal(refusal.status, 403);
  assert.equal(refusal.code, 'COMPANY_APPROVAL_REJECTED');
});

test('an approved company is not refused', () => {
  assert.equal(companyApprovalRefusal({ role: 'hiring_manager', companyApprovalStatus: 'approved', emailVerified: true }), null);
});

test('the statuses are the same three the mentor flow uses', () => {
  assert.deepEqual([...COMPANY_APPROVAL_STATUSES], ['pending', 'approved', 'rejected']);
});

// ----------------------------------------------------------- wiring guards
// These read source because the property is "no route can forget the gate",
// which is a property of the route set and not of any one function.

test('requireAuth gates hiring managers the way it gates mentors', async () => {
  const source = await readFile(new URL('../lib/auth.ts', import.meta.url), 'utf8');
  assert.match(source, /companyApprovalStatus/, 'the session does not carry the company approval status');
  // Read from the database on every request, like the mentor status, so a
  // revocation takes effect on the next request rather than at the next login.
  assert.match(source, /select\((['"`])[^'"`]*companyApprovalStatus/, 'the status is not re-read per request');
  // The codes themselves live in lib/companyApproval.ts; auth.ts must call it
  // rather than deciding again, so there is one definition of approved.
  assert.match(source, /companyApprovalRefusal/, 'requireAuth does not call the shared decision');
  assert.ok(!/companyApprovalStatus\s*!==\s*['"]approved['"]/.test(source),
    'auth.ts decides approval itself instead of calling lib/companyApproval.ts');
});

test('getSession re-reads a company\'s verified email, so the gate never trusts the token', async () => {
  const source = await readFile(new URL('../lib/auth.ts', import.meta.url), 'utf8');
  const company = source.slice(source.indexOf("if (session.role === 'hiring_manager')"));
  assert.match(company.slice(0, company.indexOf('} else {')), /session\.emailVerified = user\.emailVerified === true/);
});

test('the admin company routes exist and are admin-only', async () => {
  for (const path of ['../app/api/admin/companies/route.ts', '../app/api/admin/companies/[hiringManagerId]/route.ts', '../app/api/admin/company-names/[companyId]/route.ts']) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /requireAuth\(\[['"]admin['"]\]\)/, `${path} is not admin-only`);
  }
});

test('the user model records the company approval status with the same three values', async () => {
  const source = await readFile(new URL('../models/user.ts', import.meta.url), 'utf8');
  assert.match(source, /companyApprovalStatus/);
  assert.match(source, /companyApprovalStatus:\s*\{\s*type:\s*String,\s*enum:\s*\['pending',\s*'approved',\s*'rejected'\]/);
});
