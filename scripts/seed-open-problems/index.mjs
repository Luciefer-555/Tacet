import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import mongoose from 'mongoose';
import { OpenProblemInputSchema, normalizeSourceUrl } from './schema.mjs';
import { verifySeedReference } from './verifyReference.mjs';
import { verifyDbSeedReference } from './verifyDbReference.mjs';
import { validateSeedTarget } from '../seed-guard.mjs';
import { assertMongoUriSafeForTests } from '../../lib/mongoSafety.ts';
import { DEFAULT_HINT_TIER_WAIT_SECONDS } from '../../lib/problemDefaults.ts';
import { CHALLENGE_LANGUAGES } from '../../lib/challengeLanguages.ts';

const SYSTEM_PROFILE_ID = 'tacet@system';

function parseArgs(argv = process.argv) {
  const files = [];
  let apply = false;
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--file=')) files.push(arg.slice('--file='.length));
    else if (arg === '--apply') apply = true;
  }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--file' && argv[i + 1]) {
      files.push(argv[i + 1]);
      i += 1;
    }
  }
  return { files, apply };
}

function refuseFile(filePath) {
  const name = basename(filePath);
  if (name.startsWith('_')) {
    throw new Error(`Refusing seed file "${name}": filenames starting with "_" are reserved.`);
  }
}

function checkExampleFlag(parsed) {
  if (parsed.example === true) {
    throw new Error('Refusing seed file: contains "example": true. Example data cannot be seeded.');
  }
}

function printDryRun(validated, normalizedUrl) {
  if (validated.stages) console.log(`  ordered stages: ${validated.stages.length} (all references executed; no writes)`);
  console.log('DRY-RUN: would create/update open problem:');
  console.log(`  title: ${validated.title}`);
  console.log(`  statement: ${validated.statement}`);
  console.log(`  difficulty: ${validated.difficulty}`);
  console.log(`  problemFormat: ${validated.problemFormat}`);
  if (validated.problemFormat === 'database') {
    // Neither the reference query nor the rows it returns are printed: both are
    // the answer key for a database problem.
    console.log(`  dbType: ${validated.dbType}`);
    console.log(`  collection: ${validated.dbType === 'sql' ? 'dbproblems (SQL)' : 'dbproblems (MongoDB)'}`);
    console.log(`  expected rows: ${validated.expectedRowCount}`);
    console.log(`  comparison: ${validated.resultComparisonMode ?? 'unordered'}`);
    console.log(`  reference query: present, not printed`);
  } else {
    const visibleCases = validated.testCases.filter((tc) => !tc.hidden);
    const hiddenCases = validated.testCases.filter((tc) => tc.hidden);
    console.log(`  visible test cases: ${visibleCases.length}`);
    console.log(`  hidden test cases: ${hiddenCases.length} (not printed)`);
    console.log(`  starter code languages: ${Object.keys(validated.starterCode).join(', ')}`);
    // The solution itself is never printed; it is an answer key.
    console.log(`  reference solution: ${validated.referenceSolution ? `present, in ${validated.referenceLanguage}` : 'none'}`);
  }
  console.log(`  sourceCompany: ${validated.sourceCompany}`);
  console.log(`  sourceUrl: ${normalizedUrl}`);
  console.log(`  sourceLicence: ${validated.sourceLicence}`);
  console.log(`  sourceFetchedAt: ${validated.sourceFetchedAt}`);
  console.log(`  visibility: open`);
  if (validated.problemFormat !== 'database') {
    // Tiered hints are a coding-challenge feature; DbProblem has no such fields.
    console.log(`  hintsEnabled: true`);
    console.log(`  hintTierWaitSeconds: ${JSON.stringify(DEFAULT_HINT_TIER_WAIT_SECONDS)}`);
  }
  console.log(`  owner: ${SYSTEM_PROFILE_ID} (system service, no login)`);
  console.log('No database connection was made.');
}

async function findSystemOwner(connection) {
  let owner = await connection.collection('users').findOne({ profileId: SYSTEM_PROFILE_ID });
  if (!owner) {
    const result = await connection.collection('users').insertOne({
      username: 'Tacet System',
      profileId: SYSTEM_PROFILE_ID,
      collegeId: '',
      collegeName: '',
      email: 'system@tacet.internal',
      phone: '',
      skills: [],
      role: 'admin',
      joinedAt: new Date(),
      passwordHash: null,
      emailVerified: false,
      emailVerificationTokenIssuedAt: null,
      loggedOutAt: null,
    });
    owner = await connection.collection('users').findOne({ _id: result.insertedId });
  } else {
    // Abort if the system owner already exists with a passwordHash or wrong role
    if (owner.passwordHash) {
      throw new Error(`System owner ${SYSTEM_PROFILE_ID} already has a passwordHash. Aborting to prevent credential takeover.`);
    }
    if (owner.role !== 'admin') {
      throw new Error(`System owner ${SYSTEM_PROFILE_ID} has role '${owner.role}', expected 'admin'. Aborting.`);
    }
    if (owner.email !== 'system@tacet.internal') {
      throw new Error(`System owner ${SYSTEM_PROFILE_ID} has email '${owner.email}', expected 'system@tacet.internal'. Aborting.`);
    }
  }
  return owner;
}

/**
 * Write a SQL or MongoDB problem to `dbproblems`. `expectedResult` is the rows
 * the reference query actually returned during verification — never a value
 * read from the file — and it is stored select:false, like the reference query
 * itself, so only grading paths can read either.
 */
async function upsertDbProblem(connection, validated, normalizedUrl, ownerId, verification) {
  const collection = connection.collection('dbproblems');
  const existing = await collection.findOne({ sourceUrl: normalizedUrl });

  const problemDoc = {
    title: validated.title,
    description: validated.statement,
    difficulty: validated.difficulty,
    dbType: validated.dbType,
    schemaDefinition: validated.schemaDefinition,
    referenceQuery: validated.referenceQuery,
    expectedResult: verification.expectedResult,
    resultComparisonMode: validated.resultComparisonMode ?? 'unordered',
    status: 'open',
    // Open practice, posted by the system owner: the same shape the student
    // listing filter looks for (lib/studentProblemVisibility.ts).
    visibility: 'open',
    problemType: 'company',
    postedBy: ownerId,
    postedByRole: 'admin',
    sourceUrl: normalizedUrl,
    sourceLicence: validated.sourceLicence,
    sourceFetchedAt: new Date(validated.sourceFetchedAt),
    sourceCompany: validated.sourceCompany,
    collegeIds: [],
    collegeId: null,
    updatedAt: new Date(),
  };

  if (existing) {
    await collection.updateOne({ _id: existing._id }, { $set: problemDoc });
    return { action: 'updated', id: String(existing._id), graphSyncFailed: false, graphSyncError: null, title: validated.title };
  }

  const result = await collection.insertOne({ ...problemDoc, createdAt: new Date() });
  return { action: 'created', id: String(result.insertedId), graphSyncFailed: false, graphSyncError: null, title: validated.title };
}

async function upsertProblem(connection, validated, normalizedUrl, ownerId, isApply, verification) {
  if (validated.problemFormat === 'database') {
    return upsertDbProblem(connection, validated, normalizedUrl, ownerId, verification ?? { expectedResult: null });
  }

  const existing = await connection.collection('problems').findOne({ sourceUrl: normalizedUrl });

  // CHALLENGE_LANGUAGES is the only list; a local copy here silently dropped
  // every starter template in a language added later (Rust, most recently).
  const starterCodeLangs = Object.keys(validated.starterCode).filter((l) => CHALLENGE_LANGUAGES.includes(l));
  const problemDoc = {
    ...(validated.stages ? { stages: validated.stages } : {}),
    title: validated.title,
    description: validated.statement,
    difficulty: validated.difficulty,
    status: 'open',
    visibility: 'open',
    sourceUrl: normalizedUrl,
    sourceLicence: validated.sourceLicence,
    sourceFetchedAt: new Date(validated.sourceFetchedAt),
    sourceCompany: validated.sourceCompany,
    hintsEnabled: true,
    hintTierWaitSeconds: DEFAULT_HINT_TIER_WAIT_SECONDS,
    problemType: 'company',
    problemFormat: validated.problemFormat,
    gradingMode: 'stdin_stdout',
    language: starterCodeLangs.length ? starterCodeLangs[0] : 'python',
    enabledLanguages: starterCodeLangs.length ? starterCodeLangs : ['python'],
    testCases: validated.testCases,
    starterCode: validated.starterCode,
    // Stored select:false on the model; only grading paths read it.
    referenceSolution: validated.referenceSolution,
    referenceLanguage: validated.referenceLanguage ?? null,
    postedBy: ownerId,
    postedByRole: 'admin',
    requiredSkills: [],
    collegeIds: [],
    collegeId: undefined,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let graphSyncFailed = false;
  let graphSyncError = null;

  if (existing) {
    await connection.collection('problems').updateOne({ _id: existing._id }, { $set: problemDoc });
    problemDoc._id = existing._id;
    if (isApply) {
      try {
        const { syncProblemNode } = await import('../../lib/graphSync.ts');
        await syncProblemNode({
          id: String(existing._id),
          title: validated.title,
          difficulty: validated.difficulty,
          status: 'open',
          visibility: 'open',
          sourceUrl: normalizedUrl,
          sourceLicence: validated.sourceLicence,
          sourceFetchedAt: new Date(validated.sourceFetchedAt),
          isPublicPractice: true,
        });
      } catch (err) {
        graphSyncFailed = true;
        graphSyncError = err;
      }
    }
    return { action: 'updated', id: String(existing._id), graphSyncFailed, graphSyncError, title: validated.title };
  }

  const result = await connection.collection('problems').insertOne(problemDoc);
  problemDoc._id = result.insertedId;
  if (isApply) {
    try {
      const { syncProblemNode } = await import('../../lib/graphSync.ts');
      await syncProblemNode({
        id: String(result.insertedId),
        title: validated.title,
        difficulty: validated.difficulty,
        status: 'open',
        visibility: 'open',
        sourceUrl: normalizedUrl,
        sourceLicence: validated.sourceLicence,
        sourceFetchedAt: new Date(validated.sourceFetchedAt),
        isPublicPractice: true,
      });
    } catch (err) {
      graphSyncFailed = true;
      graphSyncError = err;
    }
  }
  return { action: 'created', id: String(result.insertedId), graphSyncFailed, graphSyncError, title: validated.title };
}

/**
 * A one-line verdict for the console. Hidden cases are named by index only: a
 * seed log that prints hidden expected outputs is an answer key (AGENTS rule 4).
 */
export function describeVerification(verification) {
  if (verification.unverifiable) return `UNVERIFIED — ${verification.reason}`;
  // A database problem has a row count instead of test cases; the rows themselves
  // are the answer key and stay out of the log (AGENTS rule 4).
  if (!Array.isArray(verification.results)) {
    return verification.verified
      ? `runs and returns ${verification.rowCount} row(s), as the statement says`
      : `FAILS — ${verification.reason}`;
  }
  if (verification.verified) return `passes all ${verification.results.length} cases`;
  const failed = verification.results.filter((result) => !result.passed).map((result) => result.index);
  return `FAILS cases ${failed.join(', ')}`;
}

/** Nothing unverified reaches the database, whatever the reason it is unverified. */
export function assertVerifiedBeforeApply(filePath, verification) {
  if (verification.verified) return;
  throw new Error(
    `Refusing to apply "${filePath}": ${describeVerification(verification)}.\n` +
      'Fix the tests or the reference solution, or set E2B_API_KEY (a coding problem) or ' +
      'SANDBOX_MONGODB_URI (a MongoDB problem) so it can be executed. ' +
      'An unverified answer key marks correct students wrong, and nobody finds out until the ranking is already published.',
  );
}

export async function confirmDatabaseName(databaseName, input = process.stdin) {
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input, output: process.stdout });
  const answer = await rl.question(`Confirm database name "${databaseName}" to apply: `);
  rl.close();
  if (answer !== databaseName) {
    throw new Error('Database name confirmation did not match. Aborting.');
  }
}

export { refuseFile, checkExampleFlag, parseArgs, printDryRun, upsertProblem, upsertDbProblem, findSystemOwner };

export async function runSeedOpenProblems(argv = process.argv) {
  const { files, apply } = parseArgs(argv);

  if (files.length === 0) {
    throw new Error('Usage: node scripts/seed-open-problems/index.mjs --file problems/pilot/<name>.json [--apply]');
  }

  // Pass 1: read, validate, normalize all files; check for duplicate sourceUrls before any write
  const prepared = [];
  const seenUrls = new Map();

  for (const filePath of files) {
    refuseFile(filePath);

    const content = await readFile(filePath, 'utf-8');
    const parsed = JSON.parse(content);
    checkExampleFlag(parsed);

    const validated = OpenProblemInputSchema.parse(parsed);
    const normalizedUrl = normalizeSourceUrl(validated.sourceUrl);

    if (seenUrls.has(normalizedUrl)) {
      throw new Error(`Duplicate normalized sourceUrl "${normalizedUrl}" across files in one run. Aborting.`);
    }
    seenUrls.set(normalizedUrl, filePath);

    // AGENTS rule 5: the stated expected output is not evidence. Run the
    // reference solution against every case, here, before anything is written.
    // A problem whose answer key is wrong marks correct students down.
    const verification = validated.problemFormat === 'coding'
      ? await verifySeedReference(validated)
      : validated.problemFormat === 'database'
        ? await verifyDbSeedReference(validated)
        : { verified: true, unverifiable: false, reason: null, results: [] };

    prepared.push({ filePath, validated, normalizedUrl, verification });

    console.log(`File: ${filePath}`);
    console.log(`  title: ${validated.title}`);
    if (validated.problemFormat === 'database') {
      // Row contents stay out of the log: the expected result is the answer key
      // for a database problem, exactly as a hidden case is for a coding one.
      console.log(`  ${validated.dbType} problem, ${validated.expectedRowCount} expected row(s)`);
    } else {
      const visibleCount = validated.testCases.filter((tc) => !tc.hidden).length;
      const hiddenCount = validated.testCases.filter((tc) => tc.hidden).length;
      console.log(`  visible test cases: ${visibleCount}, hidden test cases: ${hiddenCount}`);
    }
    console.log(`  normalized sourceUrl: ${normalizedUrl}`);
    console.log(`  reference solution: ${describeVerification(verification)}`);
  }

  const results = { created: 0, updated: 0, skipped: 0 };
  const failedSyncs = [];

  for (const { filePath, validated, normalizedUrl, verification } of prepared) {
    if (!apply) {
      printDryRun(validated, normalizedUrl);
      results.skipped += 1;
      continue;
    }

    assertVerifiedBeforeApply(filePath, verification);

    // --apply path: database safety
    const { databaseName } = validateSeedTarget({ argv, env: process.env });
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI is required for --apply.');

    const dbUrl = new URL(uri);
    const host = dbUrl.hostname;
    const port = dbUrl.port || '27017';
    console.log(`Database name: ${databaseName}`);
    console.log(`Database host: ${host}:${port}`);

    if (process.env.NODE_ENV !== 'test') {
      await confirmDatabaseName(databaseName);
    }

    assertMongoUriSafeForTests(uri, process.env);

    const connection = await mongoose.createConnection(uri).asPromise();
    try {
      const owner = await findSystemOwner(connection);
      const result = await upsertProblem(connection, validated, normalizedUrl, owner._id, true, verification);
      results[result.action] += 1;
      if (result.graphSyncFailed) {
        failedSyncs.push({ title: result.title, error: result.graphSyncError.message });
      }
    } finally {
      await connection.close();
    }
  }

  if (failedSyncs.length > 0) {
    const err = new Error('Graph sync failed for the following problems:\n' + failedSyncs.map((f) => `  - ${f.title}: ${f.error}`).join('\n'));
    err.failedSyncs = failedSyncs;
    throw err;
  }

  console.log(`\nSummary: created=${results.created} updated=${results.updated} skipped=${results.skipped}`);
  return results;
}

if (process.argv[1] && basename(process.argv[1]) === 'index.mjs' && process.argv[1].includes('seed-open-problems')) {
  runSeedOpenProblems().then(() => process.exit(0)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
