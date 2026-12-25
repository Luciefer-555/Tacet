// An outage of a database grader is never a student's wrong answer. The graders
// throw when the sandbox behind them fails, so the route records nothing, and
// return passed:false only for something the student's own query did.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { gradeMongoQuery, gradeSqlQuery } from '../lib/dbSandbox.ts';

process.env.RANKING_SERVICE_SECRET ??= 'test-only-ranking-secret';

const SQL = {
  schemaDefinition: 'CREATE TABLE t(v INTEGER); INSERT INTO t VALUES (7);',
  studentQuery: 'SELECT v FROM t',
  expectedResult: [{ v: 7 }],
};

/** Grade the SQL question with the service answering as `reply` says. */
async function gradeSqlWith(t, reply) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => { calls.push(options); return reply(); });
  try {
    return { grade: await gradeSqlQuery(SQL), calls };
  } catch (error) {
    return { error, calls };
  }
}

const json = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

for (const [name, reply] of [
  ['is unreachable', () => { throw new TypeError('fetch failed'); }],
  ['answers 500', () => json(500, { detail: 'boom' })],
  ['answers 503', () => json(503, { detail: 'boom' })],
  ['refuses our credentials', () => json(401, { detail: 'no' })],
  ['answers something that is not JSON', () => json(200, '<html>bad gateway</html>')],
  ['answers without a verdict', () => json(200, { detail: 'ok' })],
]) {
  test(`SQL: no grade is returned when the service ${name}`, async (t) => {
    const { grade, error } = await gradeSqlWith(t, reply);
    assert.equal(grade, undefined, 'an outage came back as a grade');
    assert.ok(error instanceof Error);
  });
}

test('SQL: a service that never answers is given up on, not waited for', async (t) => {
  const { calls } = await gradeSqlWith(t, () => json(200, { passed: true, actualResult: [{ v: 7 }] }));
  assert.ok(calls[0].signal instanceof AbortSignal, 'the request has no time limit');
});

test('SQL: a wrong query is still a grade', async (t) => {
  const { grade } = await gradeSqlWith(t, () => json(200, { passed: false, actualResult: [], error: 'Database operational error: no such column: x' }));
  assert.equal(grade.passed, false);
  assert.match(grade.error, /no such column/);
});

const FIXTURES = JSON.stringify([{ name: 'Alpha', score: 1 }, { name: 'Beta', score: 0 }]);
const CORRECT = JSON.stringify([{ $match: { score: 1 } }, { $project: { _id: 0, name: 1 } }]);
const mongoGrade = (studentQuery = CORRECT, schemaDefinition = FIXTURES) =>
  gradeMongoQuery({ schemaDefinition, studentQuery, expectedResult: [{ name: 'Alpha' }] });

let server;
let admin;
test.before(async () => {
  // Test commands let the server fail a command the way a real outage does.
  server = await MongoMemoryServer.create({ binary: { version: '7.0.14' }, instance: { args: ['--setParameter', 'enableTestCommands=1'] } });
  process.env.SANDBOX_MONGODB_URI = server.getUri();
  admin = await mongoose.createConnection(server.getUri()).asPromise();
});
test.after(async () => {
  await Promise.all(mongoose.connections.map((connection) => connection.close()));
  await server?.stop();
});

/** Make the sandbox database fail `command` while `fn` runs. */
async function whileFailing(command, data, fn) {
  const failPoint = (options) => admin.db.admin().command({ configureFailPoint: 'failCommand', ...options });
  await failPoint({ mode: 'alwaysOn', data: { failCommands: [command], ...data } });
  try {
    return await fn();
  } finally {
    await failPoint({ mode: 'off' });
  }
}

for (const [name, command, data] of [
  ['the connection drops while the query runs', 'aggregate', { closeConnection: true }],
  ['the connection drops while the fixtures load', 'insert', { closeConnection: true }],
  ['the sandbox is shutting down', 'aggregate', { errorCode: 11600 }],
  ['the sandbox is no longer the primary', 'aggregate', { errorCode: 10107 }],
  ['the sandbox refuses our user', 'aggregate', { errorCode: 13 }],
]) {
  test(`Mongo: no grade is returned when ${name}`, async () => {
    await whileFailing(command, data, () => assert.rejects(mongoGrade(), Error));
    assert.equal((await mongoGrade()).passed, true, 'the same query passes once the sandbox is back');
  });
}

test('Mongo: a challenge whose stored fixtures are broken is not the student\'s wrong answer', async () => {
  await assert.rejects(mongoGrade(CORRECT, '{not json'), Error);
  await assert.rejects(mongoGrade(CORRECT, JSON.stringify(Array.from({ length: 5001 }, () => ({ a: 1 })))), Error);
});

for (const [name, query] of [
  ['divides by zero', [{ $project: { bad: { $divide: ['$score', 0] } } }]],
  ['gives a stage the wrong kind of value', [{ $limit: 'three' }]],
  ['gives find a limit that is not a number', { operation: 'find', filter: {}, limit: 'three' }],
  ['uses an operator that is not allowed', [{ $match: { $where: 'true' } }]],
]) {
  test(`Mongo: a query that ${name} is still a grade`, async () => {
    const grade = await mongoGrade(JSON.stringify(query));
    assert.equal(grade.passed, false);
    assert.ok(grade.error);
  });
}
