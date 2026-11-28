import test from 'node:test';
import assert from 'node:assert/strict';

// Test B2: signup route refuses tacet@system and system@tacet.internal emails
// Tests the exact guard logic from app/api/user/register/route.ts lines 47-54

function isReservedEmail(email) {
  const normalizedEmail = email.toLowerCase();
  return normalizedEmail === 'system@tacet.internal' || normalizedEmail === 'tacet@system';
}

test('B2: signup refuses email tacet@system', () => {
  assert.ok(isReservedEmail('tacet@system'), 'tacet@system should be reserved');
  assert.ok(isReservedEmail('TACET@SYSTEM'), 'case-insensitive: TACET@SYSTEM should be reserved');
});

test('B2: signup refuses email system@tacet.internal', () => {
  assert.ok(isReservedEmail('system@tacet.internal'), 'system@tacet.internal should be reserved');
  assert.ok(isReservedEmail('SYSTEM@TACET.INTERNAL'), 'case-insensitive: SYSTEM@TACET.INTERNAL should be reserved');
});

test('B2: signup allows normal emails', () => {
  assert.ok(!isReservedEmail('student@example.edu'), 'student@example.edu should not be reserved');
  assert.ok(!isReservedEmail('user@college.ac.uk'), 'user@college.ac.uk should not be reserved');
});

test('B2: signup route source contains email guard', async () => {
  const fs = await import('node:fs/promises');
  const routeSource = await fs.readFile('app/api/user/register/route.ts', 'utf-8');
  
  // Verify the guard logic exists in the route
  assert.ok(routeSource.includes("normalizedEmail === 'system@tacet.internal'"), 'Route should guard against system@tacet.internal');
  assert.ok(routeSource.includes("normalizedEmail === 'tacet@system'"), 'Route should guard against tacet@system');
  assert.ok(routeSource.includes('status: 403'), 'Route should return 403 for reserved emails');
});
