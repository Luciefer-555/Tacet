import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateShareCode, isSafeChallengeReturnPath } from '../lib/shareCode.ts';
import { canAccessProblem, canOpenShareCode, challengeViewerMode } from '../lib/challengeAccessDecision.ts';
import { enabledLanguagesFor } from '../lib/challengeLanguages.ts';
import { isRateLimiterEnforced, shouldBypassRateLimits } from '../lib/rateLimitMode.ts';
import { CODE_EXECUTION_LIMITS, executeSnippet, judge0SubmissionPayload, judge0UrlForEnv, MAX_EXECUTION_OUTPUT_CHARS } from '../lib/codeExecutor.ts';
import { filterRankingResults } from '../lib/rankingResultPolicy.ts';

test('legacy coding problems retain their stored language when enabledLanguages is absent', () => {
  assert.deepEqual(enabledLanguagesFor({ language: 'python' }), ['python']);
  assert.deepEqual(enabledLanguagesFor({ language: 'java', enabledLanguages: [] }), ['java']);
  assert.deepEqual(enabledLanguagesFor({ language: null }), ['python']);
});

test('Judge0 payload applies resource and network isolation limits for every language', () => {
  const payload = judge0SubmissionPayload('cpp', 'int main() {}', '');
  assert.equal(payload.language_id, 54);
  assert.deepEqual(
    Object.fromEntries(Object.keys(CODE_EXECUTION_LIMITS).map((key) => [key, payload[key]])),
    CODE_EXECUTION_LIMITS,
  );
  assert.equal(payload.enable_network, false);
  assert.equal(payload.cpu_time_limit, 2);
  assert.equal(payload.wall_time_limit, 5);
  assert.equal(payload.memory_limit, 128000);
  assert.equal(MAX_EXECUTION_OUTPUT_CHARS, 65536);
});

test('every environment needs its own Judge0 endpoint; none falls back to a public one', () => {
  for (const NODE_ENV of ['production', 'development', 'test', undefined]) {
    assert.equal(judge0UrlForEnv({ NODE_ENV }), null, `NODE_ENV=${NODE_ENV} fell back to a public endpoint`);
    assert.equal(judge0UrlForEnv({ NODE_ENV, JUDGE0_URL: '   ' }), null, `NODE_ENV=${NODE_ENV} accepted a blank JUDGE0_URL`);
  }
  assert.equal(judge0UrlForEnv({ NODE_ENV: 'production', JUDGE0_URL: 'https://judge.example/submissions' }), 'https://judge.example/submissions');
  assert.equal(judge0UrlForEnv({ NODE_ENV: 'development', JUDGE0_URL: 'http://127.0.0.1:2358/submissions' }), 'http://127.0.0.1:2358/submissions');
});

test('student code is never sent to the public Judge0 when JUDGE0_URL is unset', async () => {
  const saved = { url: process.env.JUDGE0_URL, env: process.env.NODE_ENV, fetch: globalThis.fetch };
  const called = [];
  globalThis.fetch = async (url) => { called.push(String(url)); throw new Error('must not be called'); };
  delete process.env.JUDGE0_URL;
  process.env.NODE_ENV = 'development';
  try {
    await assert.rejects(executeSnippet('python', 'print(1)'), /not configured/i);
    assert.deepEqual(called, [], 'a request left the machine with no JUDGE0_URL');
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.url === undefined) delete process.env.JUDGE0_URL; else process.env.JUDGE0_URL = saved.url;
    process.env.NODE_ENV = saved.env;
  }
});

test('Rust is Judge0 language 73', () => {
  assert.equal(judge0SubmissionPayload('rust', 'fn main() {}', '').language_id, 73);
});

test('an unmapped language is refused, never run as Python', () => {
  for (const language of ['go', 'ruby', '', 'Python', 'python ', '__proto__', 'constructor', 'toString']) {
    assert.throws(
      () => judge0SubmissionPayload(language, 'x', ''),
      /unsupported language/i,
      `"${language}" was not refused`,
    );
  }
});

test('ranking results cannot update submissions outside the authorized problem batch', () => {
  const results = filterRankingResults([
    { submissionId: 'allowed', finalScore: 82, rationale: 'Good evidence', flags: ['review', { injected: true }, 'x'.repeat(200)] },
    { submissionId: 'other-problem', finalScore: 100, rationale: 'cross-tenant' },
    { submissionId: 'allowed', finalScore: 101, rationale: 'invalid score' },
    { submissionId: 'allowed', finalScore: Number.NaN, rationale: 'invalid score' },
    { submissionId: 'allowed', finalScore: 70, rationale: 'x'.repeat(5000) },
  ], ['allowed']);
  assert.equal(results.length, 2);
  assert.equal(results[0].rationale, 'Good evidence');
  assert.deepEqual(results[0].flags, ['review', 'x'.repeat(160)]);
  assert.equal(results[1].rationale.length, 4000);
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

test('access decision requires an unlock; owners keep preview access', () => {
  assert.equal(canAccessProblem({}), false);
  assert.equal(canAccessProblem({ unlocked: true }), true);
  assert.equal(canAccessProblem({ owner: true }), true);
});

test('challenge viewer distinguishes student access, owner preview, and non-owner denial', () => {
  assert.equal(challengeViewerMode({ student: true, owner: false }), 'student');
  assert.equal(challengeViewerMode({ student: false, owner: true }), 'owner-preview');
  assert.equal(challengeViewerMode({ student: false, owner: false }), null);
  assert.equal(challengeViewerMode({ student: true, owner: true }), 'student');
});

test('test enforcement allowlist turns on only named limiters and is inert outside test mode', () => {
  const testEnv = { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: ' challenge,challenge,unknown ' };
  assert.equal(isRateLimiterEnforced('challenge', testEnv), true);
  assert.equal(isRateLimiterEnforced('login', testEnv), false);
  assert.equal(isRateLimiterEnforced('recovery', testEnv), false);
  assert.equal(shouldBypassRateLimits('login', testEnv), true);
  assert.equal(isRateLimiterEnforced('submission', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'submission' }), true);
  assert.equal(shouldBypassRateLimits('submission', testEnv), true);
  assert.equal(shouldBypassRateLimits('challenge', testEnv), false);
  assert.equal(shouldBypassRateLimits('challenge', { NODE_ENV: 'test' }), true);
  assert.equal(isRateLimiterEnforced('recovery', { NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'recovery' }), true);
  assert.equal(isRateLimiterEnforced('challenge', { NODE_ENV: 'production', TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge' }), false);
  assert.equal(shouldBypassRateLimits('challenge', { NODE_ENV: 'production', TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge' }), false);
  assert.equal(shouldBypassRateLimits('login', { NODE_ENV: 'development' }), false, 'plain local dev keeps all limits active');
  assert.equal(shouldBypassRateLimits('login', { NODE_ENV: 'development', TACET_TEST_ENFORCE_RATE_LIMITS: '' }), true, 'empty test allowlist bypasses all limits');
  const nextDevTestEnv = { NODE_ENV: 'development', TACET_TEST_ENFORCE_RATE_LIMITS: 'challenge' };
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
  assert.equal(canAccessProblem({ revoked: true }), false);
});

test('rank writes apply only to the attempt that was sent and never overwrite a scored submission', async () => {
  const { buildRankWrites, rankingEligibility } = await import('../lib/rankingResultPolicy.ts');
  const sentAt = new Date('2026-11-01T00:00:00Z');
  const writes = buildRankWrites('650000000000000000000001', [
    { submissionId: '650000000000000000000002', finalScore: 80, rationale: 'r', flags: ['f'] },
    { submissionId: '650000000000000000000003', finalScore: 70, rationale: 'r', flags: [] },
  ], [{ submissionId: '650000000000000000000002', submittedAt: sentAt }]);
  assert.equal(writes.length, 1, 'results for submissions outside the snapshot are ignored');
  const { filter, update } = writes[0].updateOne;
  assert.deepEqual(filter.status, { $ne: 'scored' });
  assert.equal(filter.submittedAt.getTime(), sentAt.getTime());
  assert.deepEqual(update.$set, { aiScore: 80, aiRationale: 'r', aiFlags: ['f'], rankStale: false, status: 'scored' });
  assert.deepEqual(rankingEligibility(true), { $or: [{ correctnessScore: { $gt: 0 } }, { stagesCompleted: { $gt: 0 } }], status: { $in: ['submitted', 'failed_gate'] } });
  assert.deepEqual(rankingEligibility(false), { status: 'submitted' });
});
