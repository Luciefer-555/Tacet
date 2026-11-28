import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSourceUrl } from './schema.mjs';

test('normalizeSourceUrl lowercases host', () => {
  const result = normalizeSourceUrl('https://Example.COM/Path/');
  assert.equal(result, 'https://example.com/Path');
});

test('normalizeSourceUrl removes trailing slash', () => {
  const result = normalizeSourceUrl('https://example.com/Path/');
  assert.equal(result, 'https://example.com/Path');
});

test('normalizeSourceUrl removes fragment', () => {
  const result = normalizeSourceUrl('https://example.com/Path#section');
  assert.equal(result, 'https://example.com/Path');
});

test('normalizeSourceUrl removes query string', () => {
  const result = normalizeSourceUrl('https://example.com/Path?x=1');
  assert.equal(result, 'https://example.com/Path');
});

test('normalizeSourceUrl keeps root path', () => {
  const result = normalizeSourceUrl('https://example.com/');
  assert.equal(result, 'https://example.com/');
});
