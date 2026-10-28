import assert from 'node:assert/strict';
import test from 'node:test';
import { assertMongoUriSafeForTests } from '../lib/mongoSafety.ts';
import { assertTestMode } from './assert-test-mode.mjs';

test('NODE_ENV=test refuses an Atlas URI', () => {
  assert.throws(
    () => assertMongoUriSafeForTests('mongodb+srv://example.test/app', { NODE_ENV: 'test' }),
    /cannot connect to Atlas/,
  );
});

test('the test harness flag also refuses Atlas when the app is in development mode', () => {
  assert.throws(
    () => assertMongoUriSafeForTests('mongodb+srv://example.test/app', { NODE_ENV: 'development', TACET_TEST_HARNESS: '1' }),
    /cannot connect to Atlas/,
  );
});

test('test mode permits local in-memory Mongo URIs', () => {
  assert.doesNotThrow(() => assertMongoUriSafeForTests('mongodb://127.0.0.1:27017/tacet_test', { NODE_ENV: 'test' }));
});

test('test fixture guard requires NODE_ENV=test and refuses Atlas', () => {
  assert.throws(() => assertTestMode({ env: { NODE_ENV: 'development' } }), /only when NODE_ENV=test/);
  assert.throws(
    () => assertTestMode({ env: { NODE_ENV: 'test' }, uri: 'mongodb+srv://example.test/app' }),
    /cannot connect to Atlas/,
  );
});
