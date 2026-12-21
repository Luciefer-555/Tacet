import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clientIp } from '../lib/clientIp.ts';

const request = (headers) => new Request('http://app.test/', { headers });

test('the client IP is the X-Real-IP that Caddy sets', () => {
  assert.equal(clientIp(request({ 'x-real-ip': '203.0.113.7' })), '203.0.113.7');
  assert.equal(clientIp(request({ 'x-real-ip': ' 2001:db8::7 ' })), '2001:db8::7');
  assert.equal(clientIp(request({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' })), '203.0.113.7');
});

test('X-Forwarded-For is never used: Next.js fills it from the socket when it is absent', () => {
  assert.equal(clientIp(request({ 'x-forwarded-for': '172.18.0.5' })), 'unknown');
  assert.equal(clientIp(request({ 'x-real-ip': '', 'x-forwarded-for': '172.18.0.5' })), 'unknown');
  assert.equal(clientIp(request({})), 'unknown');
});

test('only clientIp and the sweep check read an address header', () => {
  const readers = ['app', 'lib']
    .flatMap((dir) => readdirSync(dir, { recursive: true }).map((file) => `${dir}/${String(file).replaceAll('\\', '/')}`))
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => /['"]x-(?:forwarded-for|real-ip)['"]/i.test(readFileSync(file, 'utf8')))
    .sort();
  assert.deepEqual(readers, ['lib/clientIp.ts', 'lib/rankSweepAuth.ts']);
});
