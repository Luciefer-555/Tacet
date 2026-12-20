import assert from 'node:assert/strict';
import test from 'node:test';
import { validateJwtSecret, validateRuntimeEnv } from '../lib/env.ts';

const validProductionEnv = () => ({
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb://localhost:27017/tacet_prod',
  JWT_SECRET: 'a-secure-test-fixture-that-is-longer-than-thirty-two-characters',
  APP_BASE_URL: 'https://tacet.example.test',
  RESEND_API_KEY: 'test-provider-key',
  EMAIL_FROM: 'noreply@example.test',
  RANKING_SERVICE_SECRET: 'test-ranking-shared-secret',
  NEO4J_URI: 'bolt://localhost:7687',
  NEO4J_USER: 'test-user',
  NEO4J_PASSWORD: 'test-password',
  E2B_API_KEY: 'test-e2b-key-fixture',
});

test('production config names missing required variables without echoing values', () => {
  assert.throws(
    () => validateRuntimeEnv({ NODE_ENV: 'production', JWT_SECRET: 'private-fixture-value' }),
    (error) => error.message.includes('MONGODB_URI') && !error.message.includes('private-fixture-value'),
  );
});

test('production rejects a short JWT secret', () => {
  const env = validProductionEnv();
  env.JWT_SECRET = 'too-short';
  assert.throws(() => validateRuntimeEnv(env), /JWT_SECRET must be at least 32 characters/);
});

test('JWT validation rejects obvious placeholders', () => {
  assert.throws(() => validateJwtSecret('replace-me-with-a-long-value-123456789'), /placeholder/);
});

test('production requires an HTTPS app base URL', () => {
  const env = validProductionEnv();
  env.APP_BASE_URL = 'http://tacet.example.test';
  assert.throws(() => validateRuntimeEnv(env), /must use HTTPS/);
});

test('development and test do not gain production-only validation behavior', () => {
  assert.doesNotThrow(() => validateRuntimeEnv({ NODE_ENV: 'development', JWT_SECRET: 'dev-secret', E2B_API_KEY: 'dev-key' }));
  assert.doesNotThrow(() => validateRuntimeEnv({ NODE_ENV: 'test' }));
});

test('E2B_API_KEY is required at startup in production and development, named but never echoed', () => {
  const { E2B_API_KEY: _omitted, ...withoutKey } = validProductionEnv();
  assert.throws(() => validateRuntimeEnv(withoutKey), /E2B_API_KEY/);
  assert.throws(() => validateRuntimeEnv({ ...withoutKey, E2B_API_KEY: '   ' }), /E2B_API_KEY/);
  assert.throws(
    () => validateRuntimeEnv({ NODE_ENV: 'development', JWT_SECRET: 'private-dev-value' }),
    (error) => /E2B_API_KEY/.test(error.message) && !error.message.includes('private-dev-value'),
  );
  // Unit tests inject a fake runner, so the test environment does not need the key.
  assert.doesNotThrow(() => validateRuntimeEnv({ NODE_ENV: 'test' }));
});

test('complete production configuration validates', () => {
  assert.doesNotThrow(() => validateRuntimeEnv(validProductionEnv()));
});

test('production fails closed when the test harness flag is set', () => {
  assert.throws(
    () => validateRuntimeEnv({ ...validProductionEnv(), TACET_TEST_HARNESS: '1' }),
    /TACET_TEST_HARNESS must not be set in production/,
  );
  assert.doesNotThrow(() => validateRuntimeEnv({ NODE_ENV: 'test', TACET_TEST_HARNESS: '1' }));
});
