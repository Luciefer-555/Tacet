import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliverEmailOrRespond, getAppBaseUrl, selectEmailTransport } from '../lib/email.ts';
import { hashRecoveryCode, hashResetToken, recoveryCodeMatches } from '../lib/emailSecurity.ts';
import { EMAIL_VERIFICATION_REQUIRED_CODE, studentEmailVerificationGate } from '../lib/emailVerificationGate.ts';

test('selects Resend only when configured outside tests', () => {
  assert.equal(selectEmailTransport({ NODE_ENV: 'production', RESEND_API_KEY: 'configured' }), 'resend');
  assert.equal(selectEmailTransport({ NODE_ENV: 'production', RESEND_API_KEY: 'configured', TACET_TEST_HARNESS: '1' }), 'resend');
  assert.equal(selectEmailTransport({ NODE_ENV: 'test', RESEND_API_KEY: 'configured' }), 'dev');
  assert.equal(selectEmailTransport({ NODE_ENV: 'development' }), 'dev');
});

test('uses the development base URL fallback and configured production URL', () => {
  assert.equal(getAppBaseUrl({ NODE_ENV: 'development' }), 'http://localhost:3000');
  assert.equal(getAppBaseUrl({ NODE_ENV: 'production', APP_BASE_URL: 'https://tacet.example/' }), 'https://tacet.example');
  assert.throws(() => getAppBaseUrl({ NODE_ENV: 'production' }), /APP_BASE_URL is required/);
  assert.throws(() => getAppBaseUrl({ NODE_ENV: 'production', APP_BASE_URL: 'javascript:alert(1)' }), /HTTP or HTTPS/);
});

test('hashes reset tokens and recovery codes at rest', () => {
  const resetToken = 'raw-reset-token';
  const resetHash = hashResetToken(resetToken);
  assert.match(resetHash, /^[a-f\d]{64}$/);
  assert.notEqual(resetHash, resetToken);

  const recoveryCode = '483921';
  const recoveryHash = hashRecoveryCode(recoveryCode, 'unit-test-server-secret');
  assert.match(recoveryHash, /^[a-f\d]{64}$/);
  assert.notEqual(recoveryHash, recoveryCode);
  assert.equal(recoveryCodeMatches(recoveryCode, recoveryHash, 'unit-test-server-secret'), true);
  assert.equal(recoveryCodeMatches('483922', recoveryHash, 'unit-test-server-secret'), false);
  assert.equal(recoveryCodeMatches(recoveryCode, 'legacy-plaintext', 'unit-test-server-secret'), false);
});

test('email delivery failure returns the same generic body as an unknown account', async () => {
  const genericResponse = {
    success: true,
    message: 'If an account exists, password reset instructions have been generated.',
  };
  const originalError = console.error;
  console.error = () => {};
  try {
    const knownAccountResponse = await deliverEmailOrRespond(
      async () => { throw new Error('provider failure containing no returned data'); },
      genericResponse,
      'Password reset email delivery failed.'
    );
    const unknownAccountResponse = genericResponse;
    assert.deepEqual(knownAccountResponse, unknownAccountResponse);
  } finally {
    console.error = originalError;
  }
});
test('student email verification gate exposes a stable reason code only for unverified students', () => {
  const blocked = studentEmailVerificationGate('student', false);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal(blocked.body.code, EMAIL_VERIFICATION_REQUIRED_CODE);
    assert.match(blocked.body.error, /dashboard banner/);
  }
  assert.deepEqual(studentEmailVerificationGate('student', true), { allowed: true });
  assert.deepEqual(studentEmailVerificationGate('student', false, true), { allowed: true }, 'only a missing legacy field is grandfathered');
  assert.deepEqual(studentEmailVerificationGate('student', undefined), blocked, 'unknown state stays gated without the DB legacy marker');
  assert.deepEqual(studentEmailVerificationGate('hiring_manager', false), { allowed: true });
  assert.deepEqual(studentEmailVerificationGate(undefined, false), { allowed: true });
});
process.env.NODE_ENV ??= 'test';

test('under test, mail leaves the process only for a stand-in on this machine', () => {
  const env = (RESEND_BASE_URL) => ({ NODE_ENV: 'test', RESEND_API_KEY: 'key', RESEND_BASE_URL });
  assert.equal(selectEmailTransport(env('http://127.0.0.1:4010')), 'resend');
  for (const url of [undefined, '', 'https://api.resend.com', 'http://127.0.0.1.evil.test', 'http://127.0.0.1@evil.test', 'not a url']) {
    assert.equal(selectEmailTransport(env(url)), 'dev', String(url));
  }
});
