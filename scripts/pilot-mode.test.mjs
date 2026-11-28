import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPilotMode } from '../lib/pilotMode.ts';

test('PILOT_MODE is on only for "true" or "1"', () => {
  assert.equal(isPilotMode({ PILOT_MODE: 'true' }), true);
  assert.equal(isPilotMode({ PILOT_MODE: ' TRUE ' }), true);
  assert.equal(isPilotMode({ PILOT_MODE: '1' }), true);
  assert.equal(isPilotMode({}), false);
  assert.equal(isPilotMode({ PILOT_MODE: 'false' }), false);
  assert.equal(isPilotMode({ PILOT_MODE: 'yes' }), false);
});
