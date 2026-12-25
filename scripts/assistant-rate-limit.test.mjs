import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/**
 * The assistant's rate limit: only a question that is put to the assistant
 * counts, and what a refused student is told is the real wait.
 */

for (const name of ['MONGODB_URI', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD', 'RANKING_SERVICE_SECRET']) {
  process.env[name] ??= name === 'MONGODB_URI' ? 'mongodb://127.0.0.1:1/test' : name === 'NEO4J_URI' ? 'bolt://127.0.0.1:1' : 'test-only';
}
process.env.NODE_ENV = 'test';
process.env.TACET_TEST_ENFORCE_RATE_LIMITS = 'assistant';

let mongod;
let limits;
let store;
let round;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/assistant_rate_limit_test';
  await mongoose.connect(url.toString());
  limits = await import('../lib/recoveryRateLimit.ts');
  store = await import('../lib/aiRoundStore.ts');
  round = await import('../lib/aiRound.ts');
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const id = () => String(new mongoose.Types.ObjectId());
const from = (ip) => new Request('http://tacet.test/', { headers: { 'x-real-ip': ip } });
const START = new Date('2026-12-25T10:00:00.000Z');
const at = (seconds) => new Date(START.getTime() + seconds * 1000);
const take = (userId, ip, seconds) => limits.allowAssistantAttempt(userId, from(ip), at(seconds));

test('the wait a refused student is given is what is left of the window, and asking again does not lengthen it', async () => {
  const userId = id();
  for (const second of [0, 1, 2, 3]) assert.deepEqual(await take(userId, '10.0.0.1', second), { allowed: true }, `question at ${second} s`);
  assert.deepEqual(await take(userId, '10.0.0.1', 30), { allowed: false, retryAfterSeconds: 30, max: 4, windowSeconds: 60 });
  assert.equal((await take(userId, '10.0.0.1', 59.5)).retryAfterSeconds, 1);
  assert.deepEqual(await take(userId, '10.0.0.1', 60), { allowed: true }, 'open again when the window it named has passed');
});

test('a question refused for the address does not use up one of the student\'s own', async () => {
  process.env.ASSISTANT_RATE_LIMIT_IP_MAX = '1';
  const [first, second] = [id(), id()];
  try {
    assert.equal((await take(first, '10.0.0.2', 0)).allowed, true);
    for (const second_ of [1, 2, 3, 4]) assert.equal((await take(second, '10.0.0.2', second_)).allowed, false);
  } finally {
    delete process.env.ASSISTANT_RATE_LIMIT_IP_MAX;
  }
  for (const moment of [5, 6, 7, 8]) assert.equal((await take(second, '10.0.0.3', moment)).allowed, true, `question at ${moment} s`);
  assert.equal((await take(second, '10.0.0.3', 9)).allowed, false);
});

test('a refusal for the shared address says so', () => {
  assert.equal(
    round.assistantRateRefusal({ retryAfterSeconds: 1, max: 60, windowSeconds: 60, shared: true }).error,
    'Your network has reached its limit of 60 questions every 60 seconds. Try again in 1 second.',
  );
});

test('questions the round refuses do not count, and the fifth real one is refused with the real wait', async () => {
  const userId = id();
  const problem = { _id: id(), title: 'Fix it', description: 'Fix the bug.', testCases: [] };
  let calls = 0;
  const ask = () => store.askAssistant(problem, userId, 'Why?', {
    ask: async () => { calls += 1; return 'Because.'; },
    admit: () => limits.allowAssistantAttempt(userId, from('10.0.0.4')),
  });

  for (let n = 0; n < 6; n++) assert.equal((await ask()).refusal.code, 'ASSISTANT_NOT_IN_THIS_STAGE', 'stage 1 has no assistant');
  assert.equal((await store.advanceStudentStage(problem._id, userId, 2)).ok, true);
  for (let n = 0; n < 4; n++) assert.equal((await ask()).ok, true, `question ${n + 1}`);

  const refused = await ask();
  assert.equal(refused.ok, false);
  assert.equal(refused.refusal.code, 'ASSISTANT_RATE_LIMITED');
  const seconds = refused.refusal.retryAfterSeconds;
  assert.ok(seconds > 50 && seconds <= 60, String(seconds));
  assert.equal(refused.refusal.error, `You can ask 4 questions every 60 seconds. Try again in ${seconds} seconds.`);
  assert.equal(calls, 4, 'a refused question never reaches the model');
});
