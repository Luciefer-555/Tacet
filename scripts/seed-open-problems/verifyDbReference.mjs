/**
 * Execute a database problem's reference query before it can be seeded.
 *
 * AGENTS rule 5 applies to SQL and MongoDB exactly as it does to code: a stated
 * expected result is not evidence. The reference query is run against the
 * problem's own fixtures, and the rows it returns become the stored
 * `expectedResult`. What makes that non-circular is `expectedRowCount`: the
 * author derives it from the statement by hand first, and a disagreement
 * between the hand count and the executed count is what catches a wrong answer
 * key.
 *
 * SQL runs locally through sql.js, in-process, with no service and no network.
 * MongoDB needs a real server: `SANDBOX_MONGODB_URI` if set, otherwise an
 * ephemeral mongodb-memory-server (already a devDependency, used by the test
 * suites). With neither available the verdict is "unverifiable", never
 * "verified", and `--apply` refuses the problem.
 */

import { randomUUID } from 'node:crypto';

/** Limit matching the student grading path, so verification sees the same ceiling. */
const MAX_RESULT_COUNT = 500;

/** Parse the fixtures a MongoDB problem ships. */
function parseFixtures(schemaDefinition) {
  const parsed = JSON.parse(schemaDefinition);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function verifySqlReference(problem) {
  const { executeSqlQuery } = await import('../../lib/dbSandbox.ts');
  const outcome = await executeSqlQuery({
    schemaDefinition: problem.schemaDefinition,
    query: problem.referenceQuery,
  });
  if (!outcome.success) {
    return { verified: false, unverifiable: false, reason: `reference query failed: ${outcome.error}`, rowCount: 0, expectedResult: null };
  }
  return { verified: true, unverifiable: false, reason: null, rowCount: outcome.results.length, expectedResult: outcome.results.slice(0, MAX_RESULT_COUNT) };
}

/** Open a MongoDB we may write a throwaway collection to, or report why we cannot. */
async function openMongo(env) {
  const { MongoClient } = await import('mongodb');
  if (env.SANDBOX_MONGODB_URI) {
    const client = new MongoClient(env.SANDBOX_MONGODB_URI);
    await client.connect();
    return { client, stop: async () => { await client.close(); } };
  }
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const server = await MongoMemoryServer.create();
  const client = new MongoClient(server.getUri());
  await client.connect();
  return {
    client,
    stop: async () => {
      await client.close();
      await server.stop();
    },
  };
}

async function verifyMongoReference(problem, env) {
  const { validateMongoOperators, validateMongoPipeline } = await import('../../lib/dbSandbox.ts');

  let fixtures;
  try {
    fixtures = parseFixtures(problem.schemaDefinition);
  } catch (error) {
    return { verified: false, unverifiable: false, reason: `fixtures are not valid JSON: ${error.message}`, rowCount: 0, expectedResult: null };
  }

  let query;
  try {
    query = JSON.parse(problem.referenceQuery);
  } catch (error) {
    return { verified: false, unverifiable: false, reason: `reference query is not valid JSON: ${error.message}`, rowCount: 0, expectedResult: null };
  }

  // The reference must pass the same allowlist a student's query does, or the
  // problem would be unsolvable by the only route students have.
  const pipeline = Array.isArray(query) ? query : null;
  const rejection = pipeline ? validateMongoPipeline(pipeline) : validateMongoOperators(query);
  if (rejection) {
    return { verified: false, unverifiable: false, reason: `the grader would reject this reference query: ${rejection}`, rowCount: 0, expectedResult: null };
  }

  let mongo;
  try {
    mongo = await openMongo(env);
  } catch (error) {
    return {
      verified: false,
      unverifiable: true,
      reason: `no MongoDB to verify against (${error.message}); set SANDBOX_MONGODB_URI`,
      rowCount: 0,
      expectedResult: null,
    };
  }

  const collectionName = `tmp_seed_verify_${randomUUID().replaceAll('-', '')}`;
  const collection = mongo.client.db('tacet_seed_verify').collection(collectionName);
  try {
    if (fixtures.length > 0) await collection.insertMany(fixtures.map((doc) => ({ ...doc })));
    const rows = pipeline
      ? await collection.aggregate([...pipeline, { $limit: MAX_RESULT_COUNT }]).toArray()
      : await collection.find(query, { projection: { _id: 0 } }).limit(MAX_RESULT_COUNT).toArray();
    const expectedResult = JSON.parse(JSON.stringify(rows));
    return { verified: true, unverifiable: false, reason: null, rowCount: expectedResult.length, expectedResult };
  } catch (error) {
    return { verified: false, unverifiable: false, reason: `reference query failed: ${error.message}`, rowCount: 0, expectedResult: null };
  } finally {
    await collection.drop().catch(() => {});
    await mongo.stop().catch(() => {});
  }
}

/**
 * Run a database problem's reference query and check it against the author's
 * hand-derived row count. Returns the executed rows as `expectedResult`, which
 * is what the seeder stores — never a figure taken from the file.
 */
export async function verifyDbSeedReference(problem, { env = process.env } = {}) {
  const outcome = problem.dbType === 'sql'
    ? await verifySqlReference(problem)
    : await verifyMongoReference(problem, env);

  if (!outcome.verified) return outcome;

  if (outcome.rowCount !== problem.expectedRowCount) {
    return {
      ...outcome,
      verified: false,
      reason: `the statement says ${problem.expectedRowCount} row(s) but the reference query returns ${outcome.rowCount}`,
    };
  }

  if (outcome.rowCount === 0) {
    return { ...outcome, verified: false, reason: 'the reference query returns no rows, so every wrong answer looks right' };
  }

  return outcome;
}
