import test from 'node:test';
import assert from 'node:assert/strict';

import { RANK_SWEEP_HEADER, isSweepAuthorized, sweepBatchSize } from '../lib/rankSweepAuth.ts';

const SECRET = 'a-long-test-only-sweep-secret-of-forty-chars';
const headers = (values) => new Headers(values);

test('the sweep header name is fixed', () => {
  assert.equal(RANK_SWEEP_HEADER, 'x-tacet-sweep');
});

test('with RANK_SWEEP_SECRET unset, every request is refused, even one sending an empty header', () => {
  for (const env of [{}, { RANK_SWEEP_SECRET: '' }, { RANK_SWEEP_SECRET: '   ' }]) {
    assert.equal(isSweepAuthorized(headers({}), env), false);
    assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: '' }), env), false);
    assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: 'undefined' }), env), false);
  }
});

test('a missing, wrong, truncated or extended secret is refused', () => {
  const env = { RANK_SWEEP_SECRET: SECRET };
  assert.equal(isSweepAuthorized(headers({}), env), false);
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: 'wrong' }), env), false);
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: SECRET.slice(0, -1) }), env), false);
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: `${SECRET}x` }), env), false);
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: SECRET.toUpperCase() }), env), false);
});

test('the right secret is accepted', () => {
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: SECRET }), { RANK_SWEEP_SECRET: SECRET }), true);
});

test('a request that came through the public proxy is refused even with the right secret', () => {
  // Caddy always adds X-Forwarded-For; the host cron calls the app directly and never does.
  const env = { RANK_SWEEP_SECRET: SECRET };
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: SECRET, 'x-forwarded-for': '203.0.113.9' }), env), false);
  assert.equal(isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: SECRET, 'x-real-ip': '203.0.113.9' }), env), false);
});

test('the batch size defaults small and is clamped', () => {
  assert.equal(sweepBatchSize({}), 3);
  assert.equal(sweepBatchSize({ RANK_SWEEP_BATCH: '5' }), 5);
  assert.equal(sweepBatchSize({ RANK_SWEEP_BATCH: '0' }), 1);
  assert.equal(sweepBatchSize({ RANK_SWEEP_BATCH: '-4' }), 1);
  assert.equal(sweepBatchSize({ RANK_SWEEP_BATCH: '1000' }), 20);
  assert.equal(sweepBatchSize({ RANK_SWEEP_BATCH: 'lots' }), 3);
  assert.equal(sweepBatchSize({ RANK_SWEEP_BATCH: '2.5' }), 3);
});

test('the loopback address Next.js itself records for the cron is accepted; anything else in X-Forwarded-For is not', () => {
  // next start fills X-Forwarded-For from the socket when it is absent
  // (node_modules/next/dist/server/base-server.js), so a direct call from
  // inside the container always carries the loopback address.
  const env = { RANK_SWEEP_SECRET: SECRET };
  const withFor = (value) => isSweepAuthorized(headers({ [RANK_SWEEP_HEADER]: SECRET, 'x-forwarded-for': value }), env);
  assert.equal(withFor('127.0.0.1'), true);
  assert.equal(withFor('::1'), true);
  assert.equal(withFor('::ffff:127.0.0.1'), true);
  assert.equal(withFor('127.0.0.1, 203.0.113.9'), false, 'a chain means a proxy was involved');
  assert.equal(withFor('203.0.113.9, 127.0.0.1'), false);
  assert.equal(withFor('10.0.0.5'), false, 'another container on the network');
  assert.equal(withFor(''), false);
});
