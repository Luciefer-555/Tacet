import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isPilotMode, pilotCreationRefusal } from '../lib/pilotMode.ts';
import { availableTemplates } from '../lib/problemTemplates.ts';

const PILOT = { PILOT_MODE: 'true' };

test('PILOT_MODE is on only for "true" or "1"', () => {
  assert.equal(isPilotMode({ PILOT_MODE: 'true' }), true);
  assert.equal(isPilotMode({ PILOT_MODE: ' TRUE ' }), true);
  assert.equal(isPilotMode({ PILOT_MODE: '1' }), true);
  assert.equal(isPilotMode({}), false);
  assert.equal(isPilotMode({ PILOT_MODE: 'false' }), false);
  assert.equal(isPilotMode({ PILOT_MODE: 'yes' }), false);
});

test('in the pilot a mentor may create a coding challenge and nothing else', () => {
  assert.equal(pilotCreationRefusal('mentor', 'coding', PILOT), null);
  for (const kind of ['open_ended', 'database', 'ai_variants', 'Coding', '', undefined, null, 7, ['coding']]) {
    const refusal = pilotCreationRefusal('mentor', kind, PILOT);
    assert.equal(refusal?.status, 403, `${String(kind)} was allowed`);
    assert.equal(refusal.body.success, false);
    assert.equal(refusal.body.code, 'PILOT_MODE');
    assert.match(refusal.body.error, /coding challenge/i);
  }
});

test('the pilot rule is for mentors only, and only while the flag is on', () => {
  assert.equal(pilotCreationRefusal('hiring_manager', 'database', PILOT), null);
  assert.equal(pilotCreationRefusal('mentor', 'database', {}), null);
  assert.equal(pilotCreationRefusal('mentor', 'open_ended', { PILOT_MODE: 'false' }), null);
});

test('every route that creates a problem asks the pilot rule first', () => {
  const routes = readdirSync('app/api', { recursive: true })
    .map((file) => `app/api/${String(file).replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('/route.ts'));
  const creating = routes.filter((file) => /\b(?:Problem|DbProblem)\.create\(/.test(readFileSync(file, 'utf8')));
  // If a rename made the pattern match nothing, this test would pass while checking nothing.
  assert.ok(creating.length >= 3, `found only ${creating.length} creation routes; the pattern is stale`);
  for (const file of creating) {
    const source = readFileSync(file, 'utf8');
    const check = source.indexOf('pilotCreationRefusal(session.role');
    assert.ok(check > 0, `${file} creates a problem without the pilot rule`);
    assert.ok(check < source.search(/\b(?:Problem|DbProblem)\.create\(/), `${file} asks the pilot rule after creating`);
  }
});

test('a pilot mentor keeps the one-program coding templates, in the form and at the server', () => {
  assert.deepEqual(availableTemplates({ codingOnly: true }).map((template) => template.kind), ['algorithm', 'debugging', 'code_review']);
  for (const templateKind of ['project_task', 'data_science', 'devops']) {
    assert.equal(pilotCreationRefusal('mentor', 'coding', PILOT, templateKind)?.status, 403, templateKind);
    assert.equal(pilotCreationRefusal('hiring_manager', 'coding', PILOT, templateKind), null);
    assert.equal(pilotCreationRefusal('mentor', 'coding', {}, templateKind), null);
  }
  assert.equal(pilotCreationRefusal('mentor', 'coding', PILOT, 'debugging'), null);
});
