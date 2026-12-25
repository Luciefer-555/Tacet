// `Connection` is a type: importing it as a value breaks under
// --experimental-strip-types, which keeps the named import at runtime and then
// fails with "does not provide an export named 'Connection'".
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import initSqlJs from 'sql.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { rankingServiceHeaders } from './rankingService';

const RANKING_SERVICE_URL = (process.env.RANKING_SERVICE_URL || 'http://127.0.0.1:8001').replace('localhost', '127.0.0.1');
/** Longer than the service's own limit on a query, so a slow query is graded and only a stuck service is given up on. */
const SQL_SERVICE_TIMEOUT_MS = 15_000;
const MAX_MONGO_RESULT_COUNT = 500;
const MONGO_MAX_TIME_MS = 5_000;
const MAX_MONGO_FIXTURE_COUNT = 5_000;

const ALLOWED_PIPELINE_STAGES = new Set([
  '$match', '$project', '$addFields', '$set', '$unset', '$sort', '$limit', '$skip', '$unwind',
  '$group', '$count', '$sortByCount', '$replaceRoot', '$replaceWith',
]);

const ALLOWED_MONGO_OPERATORS = new Set([
  '$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$and', '$or', '$nor', '$not',
  '$exists', '$type', '$regex', '$options', '$all', '$elemMatch', '$size',
  '$add', '$subtract', '$multiply', '$divide', '$mod', '$abs', '$ceil', '$floor', '$round', '$trunc',
  '$sqrt', '$pow', '$ln', '$log', '$log10', '$exp', '$concat', '$concatArrays', '$substr', '$substrBytes',
  '$substrCP', '$toLower', '$toUpper', '$split', '$strLenCP', '$strLenBytes', '$trim', '$ltrim', '$rtrim',
  '$replaceOne', '$replaceAll', '$ifNull', '$cond', '$switch', '$isArray', '$arrayElemAt', '$first', '$last',
  '$map', '$filter', '$reduce', '$setIntersection', '$setUnion', '$setDifference', '$setEquals',
  '$setIsSubset', '$anyElementTrue', '$allElementsTrue', '$objectToArray', '$arrayToObject', '$mergeObjects',
  '$getField', '$toString', '$toInt', '$toLong', '$toDouble', '$toDecimal', '$convert', '$toDate',
  '$dateFromString', '$dateToString', '$year', '$month', '$dayOfMonth', '$dayOfWeek', '$dayOfYear', '$hour',
  '$minute', '$second', '$millisecond', '$dateAdd', '$dateSubtract', '$dateDiff', '$dateTrunc', '$dateToParts',
  '$dateFromParts', '$cmp', '$literal', '$let', '$meta', '$sum', '$avg', '$min', '$max', '$push', '$addToSet',
]);

/**
 * The sandbox behind a grader failed, so there is no grade: the caller records
 * nothing and answers 503. The message is fixed and safe to show; the cause is
 * logged by class name only, because a driver's text can hold a hostname.
 */
export class GraderUnavailableError extends Error {
  constructor(stage: string, cause: unknown) {
    super('The database grader is unavailable right now. Nothing was graded; try again in a minute.');
    this.name = 'GraderUnavailableError';
    console.error(`[db-grader] ${stage} failed: ${cause instanceof Error ? cause.name : 'unknown error'}`);
  }
}

/** Server error codes that mean the sandbox is down, changing over, out of space or refusing us. */
const MONGO_OUTAGE_CODES = new Set([
  6, 7, 13, 18, 43, 89, 91, 112, 134, 189, 237, 262, 8000, 9001, 10107, 11600, 11601, 11602, 13435, 13436, 14031,
]);

/**
 * Whether a failed query is the student's own doing. Only an answer from a
 * working server, or an argument the driver refuses, counts as that. Anything
 * unrecognised is an outage, so a doubt never costs a student their attempt.
 */
function isStudentQueryError(error: unknown): boolean {
  const { MongoInvalidArgumentError, MongoServerError } = mongoose.mongo;
  if (error instanceof MongoInvalidArgumentError) return true;
  return error instanceof MongoServerError && !MONGO_OUTAGE_CODES.has(Number(error.code));
}

let sandboxConnectionPromise: Promise<Connection> | null = null;

async function getSandboxConnection(): Promise<Connection> {
  const uri = process.env.SANDBOX_MONGODB_URI;
  if (!uri) throw new Error('SANDBOX_MONGODB_URI is required for Mongo grading.');
  const appUri = process.env.MONGODB_URI;
  if (appUri) {
    try {
      const sandboxUrl = new URL(uri);
      const appUrl = new URL(appUri);
      if (sandboxUrl.hostname === appUrl.hostname && sandboxUrl.pathname === appUrl.pathname) {
        throw new Error('SANDBOX_MONGODB_URI must point to a database separate from MONGODB_URI.');
      }
      const sandboxUsername = decodeURIComponent(sandboxUrl.username);
      const appUsername = decodeURIComponent(appUrl.username);
      if (sandboxUsername && appUsername && sandboxUsername === appUsername) {
        throw new Error('SANDBOX_MONGODB_URI must use a sandbox-only database user.');
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('SANDBOX_MONGODB_URI must')) throw error;
    }
  }

  if (!sandboxConnectionPromise) {
    const connection = mongoose.createConnection(uri, { bufferCommands: false, maxPoolSize: 5 });
    sandboxConnectionPromise = connection.asPromise().catch((error) => {
      sandboxConnectionPromise = null;
      void connection.close();
      throw error;
    });
  }

  return sandboxConnectionPromise;
}

/**
 * Exported so the seeder can check a problem's own reference query against the
 * same allowlist student queries face. A reference the grader would reject is a
 * problem nobody can pass.
 */
export function validateMongoOperators(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const error = validateMongoOperators(item);
      if (error) return error;
    }
    return null;
  }

  if (!value || typeof value !== 'object') return null;

  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('$') && !ALLOWED_PIPELINE_STAGES.has(key) && !ALLOWED_MONGO_OPERATORS.has(key)) {
      return `Operator '${key}' is not allowed.`;
    }
    const error = validateMongoOperators(child);
    if (error) return error;
  }

  return null;
}

export function validateMongoPipeline(pipeline: unknown): string | null {
  if (!Array.isArray(pipeline)) return 'Aggregation pipeline must be an array.';
  for (const stage of pipeline) {
    if (!stage || typeof stage !== 'object' || Array.isArray(stage)) return 'Each aggregation stage must be an object.';
    const keys = Object.keys(stage);
    if (keys.length !== 1 || !ALLOWED_PIPELINE_STAGES.has(keys[0])) {
      return `Aggregation stage '${keys[0] ?? ''}' is not allowed.`;
    }
  }
  return validateMongoOperators(pipeline);
}

const sqlGradeSchema = z.object({
  passed: z.boolean(),
  actualResult: z.array(z.any()),
  expectedResult: z.any().optional(),
  error: z.string().nullish(),
});

export type SqlGradeResponse = z.infer<typeof sqlGradeSchema>;

export interface MongoGradeResponse {
  passed: boolean;
  actualResult: any[];
  expectedResult?: any[];
  error?: string | null;
}

/**
 * Normalizes document/row arrays for unordered multiset comparison
 */
export function normalizeDocs(docs: any[]): string[] {
  if (!Array.isArray(docs)) return [];
  return docs
    .map((doc) => {
      // Remove _id from comparison if present unless explicit
      const cleanDoc = { ...doc };
      if (cleanDoc._id) {
        cleanDoc._id = cleanDoc._id.toString();
      }
      return JSON.stringify(cleanDoc, Object.keys(cleanDoc).sort());
    })
    .sort();
}

/**
 * Evaluates a student's SQL query using the ranking-service SQLite sandbox.
 * Throws GraderUnavailableError when the service gives no verdict.
 */
export async function gradeSqlQuery(params: {
  schemaDefinition: string;
  studentQuery: string;
  referenceQuery?: string;
  expectedResult?: any;
  comparisonMode?: 'ordered' | 'unordered';
}): Promise<SqlGradeResponse> {
  try {
    const res = await fetch(`${RANKING_SERVICE_URL}/grade-sql`, {
      method: 'POST',
      headers: rankingServiceHeaders('application/json'),
      body: JSON.stringify({
        schemaDefinition: params.schemaDefinition,
        studentQuery: params.studentQuery,
        referenceQuery: params.referenceQuery,
        expectedResult: params.expectedResult,
        comparisonMode: params.comparisonMode || 'unordered',
      }),
      signal: AbortSignal.timeout(SQL_SERVICE_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return sqlGradeSchema.parse(await res.json());
  } catch (error) {
    throw new GraderUnavailableError('SQL service', error);
  }
}

/**
 * Runs reference query to produce expected result for SQL problems
 */
export async function executeSqlQuery(params: {
  schemaDefinition: string;
  query: string;
}): Promise<{ success: boolean; results: any[]; error?: string | null }> {
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
  });
  const database = new SQL.Database();
  try {
    database.exec(params.schemaDefinition);
    const results = database.exec(params.query).flatMap((result) =>
      result.values.map((row) => Object.fromEntries(
        result.columns.map((column, index) => [column, row[index]])
      ))
    );
    return { success: true, results, error: null };
  } catch (error) {
    return {
      success: false,
      results: [],
      error: error instanceof Error ? error.message : 'SQL query failed.',
    };
  } finally {
    database.close();
  }
}

/**
 * Evaluates a MongoDB query safely inside an ephemeral collection without eval().
 * Throws, rather than returning a failed grade, when the sandbox fails or the
 * challenge's own fixtures are unusable: neither is the student's answer.
 */
export async function gradeMongoQuery(params: {
  schemaDefinition: string; // JSON string of document fixtures
  studentQuery: string;    // JSON string: find filter object or aggregation pipeline array
  expectedResult?: any;
  referenceQuery?: string;
  comparisonMode?: 'ordered' | 'unordered';
}): Promise<MongoGradeResponse> {
  // 1. Validate fixtures
  let fixtures: any[];
  try {
    const parsed = JSON.parse(params.schemaDefinition);
    fixtures = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    throw new Error('Invalid schemaDefinition JSON fixtures.');
  }
  if (fixtures.length > MAX_MONGO_FIXTURE_COUNT) throw new Error('Fixture document limit exceeded.');

  // 2. Validate student query format (Strict JSON only, no eval)
  let queryData: any;
  try {
    queryData = JSON.parse(params.studentQuery);
  } catch (err: any) {
    return {
      passed: false,
      actualResult: [],
      error: `Query must be valid JSON: ${err.message}`,
    };
  }

  const pipeline = Array.isArray(queryData)
    ? queryData
    : queryData && typeof queryData === 'object' && queryData.operation === 'aggregate'
      ? queryData.pipeline
      : null;
  const validationError = pipeline !== null
    ? validateMongoPipeline(pipeline)
    : validateMongoOperators(queryData);
  if (validationError) {
    return { passed: false, actualResult: [], error: `Security validation failed: ${validationError}` };
  }

  const { db } = await getSandboxConnection().catch((error) => { throw new GraderUnavailableError('Mongo sandbox connection', error); });
  if (!db) throw new GraderUnavailableError('Mongo sandbox connection', null);

  // Generate ephemeral isolated collection
  const ephemeralColName = `tmp_eval_${randomUUID().replaceAll('-', '')}`;
  const tmpCol = db.collection(ephemeralColName);

  try {
    // Seed fixtures
    if (fixtures.length > 0) {
      // The student's query has not run yet, so no failure here is theirs.
      await tmpCol.insertMany(fixtures.map((doc) => ({ ...doc })))
        .catch((error) => { throw new GraderUnavailableError('Mongo fixtures', error); });
    }

    // Execute student query
    let actualResult: any[] = [];
    if (Array.isArray(queryData)) {
      // Aggregation pipeline
      actualResult = await tmpCol.aggregate([...queryData, { $limit: MAX_MONGO_RESULT_COUNT }], { maxTimeMS: MONGO_MAX_TIME_MS }).toArray();
    } else if (typeof queryData === 'object' && queryData !== null) {
      if (queryData.operation === 'aggregate' && Array.isArray(queryData.pipeline)) {
        actualResult = await tmpCol.aggregate([...queryData.pipeline, { $limit: MAX_MONGO_RESULT_COUNT }], { maxTimeMS: MONGO_MAX_TIME_MS }).toArray();
      } else if (queryData.operation === 'find') {
        const cursor = tmpCol.find(queryData.filter || {}, {
          projection: queryData.projection || { _id: 0 },
          maxTimeMS: MONGO_MAX_TIME_MS,
        }).limit(MAX_MONGO_RESULT_COUNT);
        if (queryData.sort) cursor.sort(queryData.sort);
        if (queryData.limit) cursor.limit(queryData.limit);
        actualResult = await cursor.toArray();
      } else {
        // Standard find filter object
        actualResult = await tmpCol.find(queryData, { projection: { _id: 0 }, maxTimeMS: MONGO_MAX_TIME_MS })
          .limit(MAX_MONGO_RESULT_COUNT).toArray();
      }
    } else {
      return {
        passed: false,
        actualResult: [],
        error: 'Query must be a JSON filter object or aggregation pipeline array.',
      };
    }

    // Clean actualResult serialization
    actualResult = JSON.parse(JSON.stringify(actualResult));

    // Determine expected result
    let expected = params.expectedResult;
    if (expected === undefined && params.referenceQuery) {
      const refParsed = JSON.parse(params.referenceQuery);
      if (Array.isArray(refParsed)) {
        const refError = validateMongoPipeline(refParsed);
        if (refError) throw new Error(`Reference query rejected: ${refError}`);
        expected = await tmpCol.aggregate([...refParsed, { $limit: MAX_MONGO_RESULT_COUNT }], { maxTimeMS: MONGO_MAX_TIME_MS }).toArray();
      } else {
        const refError = validateMongoOperators(refParsed);
        if (refError) throw new Error(`Reference query rejected: ${refError}`);
        expected = await tmpCol.find(refParsed, { projection: { _id: 0 }, maxTimeMS: MONGO_MAX_TIME_MS })
          .limit(MAX_MONGO_RESULT_COUNT).toArray();
      }
      expected = JSON.parse(JSON.stringify(expected));
    }

    // Compare results
    let passed = false;
    const mode = params.comparisonMode || 'unordered';
    if (mode === 'ordered') {
      passed = JSON.stringify(actualResult) === JSON.stringify(expected);
    } else {
      const normActual = normalizeDocs(actualResult);
      const normExpected = normalizeDocs(expected || []);
      passed = JSON.stringify(normActual) === JSON.stringify(normExpected);
    }

    return {
      passed,
      actualResult,
      expectedResult: expected,
      error: null,
    };
  } catch (error) {
    if (error instanceof GraderUnavailableError) throw error;
    if (!isStudentQueryError(error)) throw new GraderUnavailableError('Mongo query', error);
    return {
      passed: false,
      actualResult: [],
      error: 'Database query execution failed.',
    };
  } finally {
    // Drop ephemeral collection unconditionally
    await tmpCol.drop().catch(() => {});
  }
}
