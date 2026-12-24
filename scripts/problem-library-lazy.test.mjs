// Every pilot problem carries a plausible wrong answer, and its tests reject it.
// The library and original sets are checked by their own suites; this covers
// the rest: the staged token predictor, the three TACET problems and the four
// database problems.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { PILOT_DIR, firstFailure, firstPass, gradableUnits, loadLibraryProblem } from './problem-library/checks.mjs';
import { verifyDbSeedReference } from './seed-open-problems/verifyDbReference.mjs';
import { executeSqlQuery, gradeMongoQuery } from '../lib/dbSandbox.ts';

const CODING = ['staged-token-predictor', 'tacet-hint-leak-check', 'tacet-shared-fingerprints', 'tacet-stable-ranks'];
const DATABASE = ['mongo-duplicate-contacts', 'mongo-slow-endpoints', 'sql-refund-rate-by-plan', 'sql-stalled-signups'];

test('every pilot problem has a lazy wrong solution', () => {
  const missing = readdirSync(PILOT_DIR).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5)).filter((slug) => {
    const { raw } = loadLibraryProblem(slug);
    if (raw.problemFormat === 'database') return !raw.library?.lazyQuery;
    const metas = raw.stages ? raw.library?.stages : [raw.library];
    return metas?.length !== (raw.stages?.length ?? 1) || metas.some((meta) => !meta?.lazySolution);
  });
  assert.deepEqual(missing, []);
});

for (const slug of CODING) {
  const { raw } = loadLibraryProblem(slug);
  const units = gradableUnits({ ...raw, library: raw.library ?? { stages: [] } });
  for (const [index, unit] of units.entries()) {
    const name = `${slug}${raw.stages ? ` stage ${index + 1}` : ''}`;
    test(`${name}: the lazy solution passes a visible case`, async () => {
      assert.notEqual(await firstPass(unit.meta.lazySolution, unit.testCases.filter((c) => !c.hidden)), -1);
    });
    test(`${name}: a hidden case rejects the lazy solution`, async () => {
      assert.notEqual(await firstFailure(unit.meta.lazySolution, unit.testCases.filter((c) => c.hidden)), -1);
    });
  }
}

// Two more rules the fingerprint statement spells out, each broken on purpose.
const BROKEN_RULES = {
  'case is kept': ['stripped = line.strip()', 'stripped = line.strip().lower()'],
  'whitespace runs collapse to one space': ['" ".join(stripped.split())', 'stripped'],
};

for (const [rule, [from, to]] of Object.entries(BROKEN_RULES)) {
  test(`tacet-shared-fingerprints: a hidden case checks that ${rule}`, async () => {
    const { raw } = loadLibraryProblem('tacet-shared-fingerprints');
    assert.ok(raw.referenceSolution.includes(from));
    const broken = raw.referenceSolution.replace(from, to);
    assert.notEqual(await firstFailure(broken, raw.testCases.filter((c) => c.hidden)), -1);
  });
}

let server;
test.before(async () => {
  server = await MongoMemoryServer.create();
  process.env.SANDBOX_MONGODB_URI = server.getUri();
});
test.after(async () => {
  await Promise.all(mongoose.connections.map((connection) => connection.close()));
  await server?.stop();
});

for (const slug of DATABASE) {
  test(`${slug}: the lazy query runs and is rejected`, async () => {
    const { raw } = loadLibraryProblem(slug);
    const { expectedResult, verified } = await verifyDbSeedReference(raw, { env: {} });
    assert.equal(verified, true);
    const lazy = raw.library.lazyQuery;
    if (raw.dbType === 'mongodb') {
      const graded = await gradeMongoQuery({ schemaDefinition: raw.schemaDefinition, studentQuery: lazy, expectedResult, comparisonMode: raw.resultComparisonMode });
      assert.equal(graded.error ?? null, null);
      assert.equal(graded.passed, false);
    } else {
      const run = await executeSqlQuery({ schemaDefinition: raw.schemaDefinition, query: lazy });
      assert.equal(run.success, true, run.error);
      assert.ok(run.results.length > 0);
      assert.notDeepEqual(run.results, expectedResult);
    }
  });
}
