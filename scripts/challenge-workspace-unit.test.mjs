import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateShareCode, isSafeChallengeReturnPath } from '../lib/shareCode.ts';
import { canAccessProblem, canOpenShareCode, challengeViewerMode } from '../lib/challengeAccessDecision.ts';
import { enabledLanguagesFor } from '../lib/challengeLanguages.ts';
import { isRateLimiterEnforced, shouldBypassRateLimits } from '../lib/rateLimitMode.ts';

test('legacy coding problems retain their stored language when enabledLanguages is absent', () => {
  assert.deepEqual(enabledLanguagesFor({ language: 'python' }), ['python']);
  assert.deepEqual(enabledLanguagesFor({ language: 'java', enabledLanguages: [] }), ['java']);
  assert.deepEqual(enabledLanguagesFor({ language: null }), ['python']);
});

test('share code is eight unambiguous characters', () => {
  const code = generateShareCode();
  assert.equal(code.length, 8);
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
});

test('share codes are independently generated', () => {
  const generated = new Set(Array.from({ length: 100 }, () => generateShareCode()));
  assert.ok(generated.size > 95);
});

test('challenge return paths accept only local challenge routes', () => {
  assert.equal(isSafeChallengeReturnPath('/challenge/ABCDEFG2'), true);
  assert.equal(isSafeChallengeReturnPath('//evil.example/challenge/ABCDEFG2'), false);
  assert.equal(isSafeChallengeReturnPath('https://evil.example'), false);
  assert.equal(isSafeChallengeReturnPath('/dashboard'), false);
});

test('access decision accepts class members, prior unlocks, and owners', () => {
  assert.equal(canAccessProblem({ classMember: true }), true);
  assert.equal(canAccessProblem({ unlocked: true }), true);
  assert.equal(canAccessProblem({ owner: true }), true);
  assert.equal(canAccessProblem({}), false);
});

test('challenge viewer distinguishes student access, owner preview, and non-owner denial', () => {
  assert.equal(challengeViewerMode({ student: true, owner: false }), 'student');
  assert.equal(challengeViewerMode({ student: false, owner: true }), 'owner-preview');
  assert.equal(challengeViewerMode({ student: false, owner: false }), null);
  assert.equal(challengeViewerMode({ student: true, owner: true }), 'student');
});

test('test enforcement allowlist turns on only named limiters and is inert outside test mode', () => {
  const testEnv = { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: ' challenge, notes-transcription,challenge,unknown ' };
  assert.equal(isRateLimiterEnforced('challenge', testEnv), true);
  assert.equal(isRateLimiterEnforced('notes-transcription', testEnv), true);
  assert.equal(isRateLimiterEnforced('login', testEnv), false);
  assert.equal(isRateLimiterEnforced('recovery', testEnv), false);
  assert.equal(shouldBypassRateLimits('login', testEnv), true);
  assert.equal(shouldBypassRateLimits('challenge', testEnv), false);
  assert.equal(shouldBypassRateLimits('challenge', { NODE_ENV: 'test' }), true);
  assert.equal(isRateLimiterEnforced('recovery', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'recovery' }), true);
  assert.equal(isRateLimiterEnforced('challenge', { NODE_ENV: 'production', TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge' }), false);
  assert.equal(shouldBypassRateLimits('challenge', { NODE_ENV: 'production', TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge' }), false);
  assert.equal(shouldBypassRateLimits('login', { NODE_ENV: 'development' }), false, 'plain local dev keeps all limits active');
  assert.equal(shouldBypassRateLimits('login', { NODE_ENV: 'development', TACET_TEST_ENFORCE_RATE_LIMITS: '' }), true, 'empty test allowlist bypasses all limits');
  const nextDevTestEnv = { NODE_ENV: 'development', TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge,notes-transcription' };
  assert.equal(isRateLimiterEnforced('challenge', nextDevTestEnv), true);
  assert.equal(isRateLimiterEnforced('login', nextDevTestEnv), false);
  assert.equal(shouldBypassRateLimits('login', nextDevTestEnv), true);
  assert.equal(shouldBypassRateLimits('challenge', nextDevTestEnv), false);
  assert.equal(shouldBypassRateLimits('login', { NODE_ENV: 'production', TACET_TEST_ENFORCE_RATE_LIMITS: '' }), false, 'production always enforces limits');
  assert.equal(shouldBypassRateLimits('login', { NODE_ENV: 'development', TACET_TEST_HARNESS: '1' }), false);
});

test('revoked links block new and existing share access while expiry blocks only new unlocks', () => {
  assert.equal(canOpenShareCode({ hasCode: true, revoked: true }), false);
  assert.equal(canOpenShareCode({ hasCode: true, expired: true }), false);
  assert.equal(canOpenShareCode({ hasCode: true, audienceAllowed: false }), false);
  assert.equal(canOpenShareCode({ hasCode: true }), true);
  assert.equal(canAccessProblem({ unlocked: true, revoked: true }), false);
  assert.equal(canAccessProblem({ unlocked: true, expired: true }), true);
  assert.equal(canAccessProblem({ unlocked: true, shareCode: 'NEWA2345', unlockedShareCode: 'OLDA2345' }), false);
  assert.equal(canAccessProblem({ classMember: true, revoked: true }), true);
});
