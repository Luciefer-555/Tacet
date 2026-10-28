import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSeedPassword, validateSeedTarget } from './seed-guard.mjs';

const devEnv = { NODE_ENV: 'development', MONGODB_URI: 'mongodb://127.0.0.1:27017/tacet_local_dev' };

test('seed requires explicit operator confirmation', () => {
  assert.throws(() => validateSeedTarget({ argv: [], env: devEnv }), /--allow/);
});

test('seed refuses production regardless of target database name', () => {
  assert.throws(
    () => validateSeedTarget({ argv: ['--allow'], env: { ...devEnv, NODE_ENV: 'production' } }),
    /disabled in production/,
  );
});

test('seed requires a database name ending in _dev or _test', () => {
  assert.throws(
    () => validateSeedTarget({ argv: ['--allow'], env: { ...devEnv, MONGODB_URI: 'mongodb://127.0.0.1:27017/tacet_prod' } }),
    /must end in _dev or _test/,
  );
});

test('seed accepts an explicitly allowed development database', () => {
  assert.deepEqual(
    validateSeedTarget({ argv: ['--allow'], env: devEnv }),
    { databaseName: 'tacet_local_dev' },
  );
});

test('a chosen development password requires an explicit flag and minimum length', () => {
  const env = { ...devEnv, TACET_DEV_SEED_PASSWORD: 'temporary-dev-only-password' };
  assert.throws(() => validateSeedPassword({ argv: ['--allow'], env }), /--set-password/);
  assert.throws(
    () => validateSeedPassword({ argv: ['--set-password'], env: { ...env, TACET_DEV_SEED_PASSWORD: 'short' } }),
    /at least 12 characters/,
  );
  assert.equal(validateSeedPassword({ argv: ['--set-password'], env }), env.TACET_DEV_SEED_PASSWORD);
});
