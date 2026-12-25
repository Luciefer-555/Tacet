import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scheduleRefusal, scheduleState, sessionDeadlineMs } from '../lib/challengeSchedule.ts';

const now = Date.UTC(2026, 11, 1, 10, 0);
const at = (minutes) => new Date(now + minutes * 60_000);

test('schedule state: not open before opensAt, closed after closesAt', () => {
  assert.equal(scheduleState({}, now), 'open');
  assert.equal(scheduleState({ opensAt: at(5) }, now), 'not_open');
  assert.equal(scheduleState({ opensAt: at(-5), closesAt: at(5) }, now), 'open');
  assert.equal(scheduleState({ closesAt: at(-1) }, now), 'closed');
  assert.equal(scheduleState({ closesAt: at(-0.5) }, now, 60_000), 'open', 'grace keeps it open for a minute');
});

test('Run is refused after closesAt at once; Submit gets the 60 s grace', () => {
  assert.equal(scheduleRefusal({ opensAt: at(5) }, 'run', now).body.code, 'NOT_OPEN_YET');
  assert.equal(scheduleRefusal({ closesAt: at(-0.5) }, 'run', now).body.code, 'CHALLENGE_CLOSED');
  assert.equal(scheduleRefusal({ closesAt: at(-0.5) }, 'submit', now), null);
  assert.equal(scheduleRefusal({ closesAt: at(-2) }, 'submit', now).status, 403);
  assert.equal(scheduleRefusal({}, 'run', now), null);
});

test('a timed session ends at its time limit or closesAt, whichever is first', () => {
  const startedAt = at(0);
  assert.equal(sessionDeadlineMs(startedAt, 60, null), now + 60 * 60_000);
  assert.equal(sessionDeadlineMs(startedAt, 60, at(5)), now + 5 * 60_000);
  assert.equal(sessionDeadlineMs(startedAt, 10, at(30)), now + 10 * 60_000);
});

test('the state on a dashboard also knows a draft and a challenge closed by hand', async () => {
  const { challengeState } = await import('../lib/challengeSchedule.ts');
  const now = Date.parse('2026-12-25T10:00:00Z');
  const before = '2026-12-25T09:00:00Z';
  const after = '2026-12-25T11:00:00Z';
  for (const [problem, expected] of [
    [{}, 'open'],
    [{ status: 'open', closesAt: after }, 'open'],
    [{ status: 'open', opensAt: after }, 'not_open'],
    [{ status: 'open', closesAt: before }, 'closed'],
    [{ status: 'closed', closesAt: after }, 'closed'],
    [{ status: 'draft' }, 'draft'],
  ]) assert.equal(challengeState(problem, now), expected, JSON.stringify(problem));
});
