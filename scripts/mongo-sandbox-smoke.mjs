/** Uses the production sandbox helpers; requires explicit authorization to write fixtures. */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { executeSqlQuery, gradeMongoQuery } from '../lib/dbSandbox.ts';

export async function runDatabaseSmoke({ env = process.env, mongo = gradeMongoQuery } = {}) {
  if (!env.SANDBOX_MONGODB_URI) throw new Error('SANDBOX_MONGODB_URI is required; no fallback is permitted.');
  const sql = await executeSqlQuery({ schemaDefinition: 'CREATE TABLE smoke(value INTEGER); INSERT INTO smoke VALUES(42);', query: 'SELECT value FROM smoke' });
  const isolated = await executeSqlQuery({ schemaDefinition: '', query: 'SELECT value FROM smoke' });
  const results = [
    { name: 'sql', passed: sql.success && JSON.stringify(sql.results) === '[{"value":42}]' },
    { name: 'sql-isolation', passed: !isolated.success },
  ];
  for (const [name, studentQuery] of [['mongo', '{"value":42}'], ['mongo-operator-rejected', '{"$where":"true"}']]) {
    try {
      const result = await mongo({ schemaDefinition: '[{"value":42},{"value":7}]', studentQuery, expectedResult: [{ value: 42 }] });
      results.push({ name, passed: name === 'mongo' ? result.passed === true
        : result.passed === false && String(result.error).startsWith('Security validation failed:') });
    } catch {
      results.push({ name, passed: false });
    }
  }
  return results;
}

async function main() {
  if (!process.argv.includes('--allow')) throw new Error('Explicit authorization is required for sandbox fixture writes.');
  try {
    const results = await runDatabaseSmoke();
    for (const result of results) console.log(`${result.passed ? 'PASS' : 'FAIL'} ${result.name}`);
    process.exitCode = results.every(r => r.passed) ? 0 : 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Smoke failed. Check sandbox configuration, authorization, and service health.'); process.exitCode = 1; });
}
