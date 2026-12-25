import assert from 'node:assert/strict';
import { companyIdForRegistration, registerSchema } from '../lib/registrationSecurity.ts';

const base = {
  username: 'Audit User',
  email: 'audit@example.edu',
  phone: '+1234567890',
  password: 'safe-password-123',
};

assert.equal(registerSchema.safeParse({ ...base, role: 'admin' }).success, false, 'admin role must be rejected');

const suppliedCompany = registerSchema.parse({ ...base, role: 'hiring_manager', collegeName: 'Acme', dateOfBirth: '1990-01-01', companyId: 'ATTACKER_CONTROLLED' });
assert.equal('companyId' in suppliedCompany, false, 'request companyId must be ignored');

const companyIdOne = companyIdForRegistration(suppliedCompany.role);
const companyIdTwo = companyIdForRegistration(suppliedCompany.role);
assert.match(companyIdOne, /^COMP_[a-f0-9]{48}$/);
assert.notEqual(companyIdOne, companyIdTwo, 'hiring-manager company IDs must be unique');

const student = registerSchema.parse({ ...base, dateOfBirth: '1990-01-01' });
assert.equal(student.role, 'student', 'omitted role must preserve student signup');
assert.equal('companyId' in student, false, 'student signup must have no companyId');
assert.equal(companyIdForRegistration(student.role), undefined, 'student signup must not generate companyId');

console.log('Registration security checks passed: admin rejected; supplied companyId stripped; distinct HM IDs; student defaults unchanged.');
import { assertTestMode } from './assert-test-mode.mjs';

assertTestMode();
