import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { OpenProblemInputSchema, normalizeSourceUrl } from './schema.mjs';
import { verifyDbSeedReference } from './verifyDbReference.mjs';
import { assertVerifiedBeforeApply, describeVerification, upsertDbProblem } from './index.mjs';

/**
 * Database pilot problems (item 9b). SQL runs locally through sql.js, so the
 * execution gate is covered here. MongoDB needs a real server, which belongs in
 * the slower suites; what is checked here is that a reference query the grader
 * would reject never gets as far as execution.
 */

const SQL_PROBLEM = {
  title: 'Count the rows',
  statement: 'Count them.',
  difficulty: 'Easy',
  problemFormat: 'database',
  dbType: 'sql',
  schemaDefinition:
    'CREATE TABLE t (a INTEGER, b TEXT);\n' +
    "INSERT INTO t (a, b) VALUES (1, 'x'), (2, 'y'), (3, 'x');\n",
  referenceQuery: "SELECT b AS b, COUNT(*) AS n FROM t GROUP BY b ORDER BY b;",
  resultComparisonMode: 'ordered',
  expectedRowCount: 2,
  sourceCompany: 'TACET',
  sourceUrl: 'https://syncin.vercel.app/problems/open/count-the-rows',
  sourceLicence: 'CC BY 4.0, authored in-house for the TACET SVCE pilot',
  sourceFetchedAt: '2026-12-08T00:00:00Z',
};

const MONGO_PROBLEM = {
  ...SQL_PROBLEM,
  dbType: 'mongodb',
  schemaDefinition: JSON.stringify([{ a: 1 }, { a: 2 }]),
  referenceQuery: JSON.stringify([{ $match: { a: { $gte: 1 } } }]),
  sourceUrl: 'https://syncin.vercel.app/problems/open/mongo-count',
};

test('schema accepts a database problem', () => {
  const result = OpenProblemInputSchema.safeParse(SQL_PROBLEM);
  assert.equal(result.success, true, result.success ? '' : JSON.stringify(result.error.issues));
});

test('schema requires every field a database problem is graded by', () => {
  for (const field of ['dbType', 'schemaDefinition', 'referenceQuery', 'expectedRowCount']) {
    const result = OpenProblemInputSchema.safeParse({ ...SQL_PROBLEM, [field]: undefined });
    assert.equal(result.success, false, `${field} should be required`);
    assert.ok(result.error.issues.some((issue) => issue.path.includes(field)), `${field} should be named in the error`);
  }
});

test('schema refuses stdin/stdout grading fields on a database problem', () => {
  for (const [field, value] of [
    ['testCases', [{ input: 'a', expectedOutput: 'b', hidden: true }]],
    ['starterCode', { python: 'pass' }],
    ['referenceSolution', 'print(1)'],
    ['referenceLanguage', 'python'],
  ]) {
    const result = OpenProblemInputSchema.safeParse({ ...SQL_PROBLEM, [field]: value });
    assert.equal(result.success, false, `${field} should be refused`);
  }
});

test('an expectedResult written into the file is dropped, never trusted', () => {
  const parsed = OpenProblemInputSchema.parse({ ...SQL_PROBLEM, expectedResult: [{ b: 'lies' }] });
  assert.equal(parsed.expectedResult, undefined, 'the answer key may only come from execution');
});

test('a coding problem still needs its test cases and starter code', () => {
  const coding = {
    ...SQL_PROBLEM,
    problemFormat: 'coding',
    dbType: undefined,
    schemaDefinition: undefined,
    referenceQuery: undefined,
    expectedRowCount: undefined,
  };
  assert.equal(OpenProblemInputSchema.safeParse(coding).success, false);
  const withCases = OpenProblemInputSchema.safeParse({
    ...coding,
    testCases: [{ input: '1', expectedOutput: '1', hidden: true }],
    starterCode: { python: 'pass' },
    referenceSolution: 'print(input())',
    referenceLanguage: 'python',
  });
  assert.equal(withCases.success, true, withCases.success ? '' : JSON.stringify(withCases.error.issues));
});

test('an open-ended problem still needs its test cases and starter code', () => {
  const result = OpenProblemInputSchema.safeParse({
    ...SQL_PROBLEM,
    problemFormat: 'open_ended',
    dbType: undefined,
    schemaDefinition: undefined,
    referenceQuery: undefined,
    expectedRowCount: undefined,
  });
  assert.equal(result.success, false, 'an open-ended problem with no cases should still be refused');
});

test('a SQL reference query is executed and matched against the stated row count', async () => {
  const verification = await verifyDbSeedReference(SQL_PROBLEM);
  assert.equal(verification.verified, true, verification.reason ?? '');
  assert.equal(verification.rowCount, 2);
  assert.deepEqual(verification.expectedResult, [{ b: 'x', n: 2 }, { b: 'y', n: 1 }]);
});

test('a row count the author got wrong fails verification', async () => {
  const verification = await verifyDbSeedReference({ ...SQL_PROBLEM, expectedRowCount: 5 });
  assert.equal(verification.verified, false);
  assert.match(verification.reason, /says 5 row\(s\) but the reference query returns 2/);
});

test('a reference query that does not run fails verification', async () => {
  const verification = await verifyDbSeedReference({ ...SQL_PROBLEM, referenceQuery: 'SELECT * FROM nope;' });
  assert.equal(verification.verified, false);
  assert.match(verification.reason, /reference query failed/);
});

test('a reference query returning nothing fails verification', async () => {
  const verification = await verifyDbSeedReference({
    ...SQL_PROBLEM,
    referenceQuery: 'SELECT b FROM t WHERE a > 99;',
    expectedRowCount: 1,
  });
  assert.equal(verification.verified, false);
  assert.match(verification.reason, /returns 0|no rows/);
});

test('a MongoDB reference query the grader would reject never reaches a server', async () => {
  const verification = await verifyDbSeedReference({
    ...MONGO_PROBLEM,
    referenceQuery: JSON.stringify([{ $lookup: { from: 'other', localField: 'a', foreignField: 'a', as: 'joined' } }]),
  });
  assert.equal(verification.verified, false);
  assert.equal(verification.unverifiable, false, 'this is a bad query, not a missing server');
  assert.match(verification.reason, /the grader would reject this reference query/);
});

test('malformed MongoDB fixtures are reported, not executed', async () => {
  const verification = await verifyDbSeedReference({ ...MONGO_PROBLEM, schemaDefinition: '{not json' });
  assert.equal(verification.verified, false);
  assert.match(verification.reason, /fixtures are not valid JSON/);
});

test('an unverified database problem is refused before it is applied', () => {
  const verification = { verified: false, unverifiable: false, reason: 'reference query failed: no such table', rowCount: 0 };
  assert.match(describeVerification(verification), /FAILS — reference query failed/);
  assert.throws(
    () => assertVerifiedBeforeApply('problems/pilot/x.json', verification),
    /Refusing to apply/
  );
});

test('a verified database problem is written to dbproblems as open practice', async () => {
  const writes = [];
  const connection = {
    collection: (name) => {
      assert.equal(name, 'dbproblems', 'a database problem must not land in the coding collection');
      return {
        findOne: async () => null,
        updateOne: async (query, update) => writes.push({ query, update }),
        insertOne: async (doc) => { writes.push({ insert: doc }); return { insertedId: 'new-id' }; },
      };
    },
  };

  const validated = OpenProblemInputSchema.parse(SQL_PROBLEM);
  const verification = await verifyDbSeedReference(validated);
  const result = await upsertDbProblem(
    connection,
    validated,
    normalizeSourceUrl(validated.sourceUrl),
    'owner-id',
    verification
  );

  assert.equal(result.action, 'created');
  const insert = writes.find((write) => write.insert).insert;
  assert.equal(insert.visibility, 'open');
  assert.equal(insert.problemType, 'company');
  assert.equal(insert.postedByRole, 'admin');
  assert.equal(insert.dbType, 'sql');
  assert.equal(insert.resultComparisonMode, 'ordered');
  assert.deepEqual(insert.collegeIds, [], 'an open practice problem targets no college');
  // The stored answer key is what execution produced.
  assert.deepEqual(insert.expectedResult, verification.expectedResult);
});

test('the pilot set carries SQL and MongoDB problems that parse', () => {
  const dir = resolve(process.cwd(), 'problems', 'pilot');
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  const databaseProblems = files
    .map((name) => OpenProblemInputSchema.parse(JSON.parse(readFileSync(resolve(dir, name), 'utf-8'))))
    .filter((problem) => problem.problemFormat === 'database');

  const sql = databaseProblems.filter((problem) => problem.dbType === 'sql');
  const mongo = databaseProblems.filter((problem) => problem.dbType === 'mongodb');
  assert.ok(sql.length >= 2, `the pilot needs at least 2 SQL problems, found ${sql.length}`);
  assert.ok(mongo.length >= 2, `the pilot needs at least 2 MongoDB problems, found ${mongo.length}`);
});

test('every SQL pilot problem passes its own reference query', async () => {
  const dir = resolve(process.cwd(), 'problems', 'pilot');
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  for (const name of files) {
    const problem = OpenProblemInputSchema.parse(JSON.parse(readFileSync(resolve(dir, name), 'utf-8')));
    if (problem.problemFormat !== 'database' || problem.dbType !== 'sql') continue;
    const verification = await verifyDbSeedReference(problem);
    assert.equal(verification.verified, true, `${name}: ${verification.reason ?? ''}`);
  }
});
