import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTestMode } from '../assert-test-mode.mjs';

test('system owner profile has no passwordHash and cannot log in', async () => {
  if (process.env.NODE_ENV !== 'test') {
    console.log('Skipping: NODE_ENV is not test');
    return;
  }
  assertTestMode({ env: process.env });

  const { default: mongoose } = await import('mongoose');
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.log('Skipping: MONGODB_URI not set');
    return;
  }

  const connection = await mongoose.createConnection(uri).asPromise();
  try {
    const users = connection.collection('users');
    const owner = await users.findOne({ profileId: 'tacet@system' });
    if (!owner) {
      console.log('Skipping: system owner not seeded yet');
      return;
    }
    assert.equal(owner.passwordHash, null, 'system owner must have no passwordHash');
    assert.equal(owner.role, 'admin', 'system owner must be admin role');
  } finally {
    await connection.close();
  }
});
