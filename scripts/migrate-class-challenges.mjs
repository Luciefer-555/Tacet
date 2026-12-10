import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLASS_MIGRATION_VERSION, planMentorClassMigration } from './classes-migration-lib.mjs';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env.local') });

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required');
const databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''));
if (databaseName !== 'tacet_dev') {
  throw new Error('Migration is restricted to the confirmed tacet_dev database');
}
const apply = process.argv.includes('--apply');
const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const generateCode = () => Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');

await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
try {
  const db = mongoose.connection.db;
  const [standard, database] = await Promise.all([
    db.collection('problems').find({}, { projection: { postedByRole: 1, problemType: 1, classId: 1, shareCode: 1, legacyClassMigrationVersion: 1 } }).toArray(),
    db.collection('dbproblems').find({}, { projection: { postedByRole: 1, problemType: 1, classId: 1, shareCode: 1, legacyClassMigrationVersion: 1 } }).toArray(),
  ]);
  const plan = planMentorClassMigration({ standard, database, generateCode });
  const report = {
    database: databaseName,
    mode: apply ? 'apply' : 'dry-run',
    migrationVersion: CLASS_MIGRATION_VERSION,
    scanned: { problems: standard.length, dbproblems: database.length },
    candidates: {
      problems: plan.filter((row) => row.collection === 'problems').length,
      dbproblems: plan.filter((row) => row.collection === 'dbproblems').length,
      total: plan.length,
    },
    changed: { problems: 0, dbproblems: 0, total: 0 },
    collectionsWritten: [],
  };

  if (apply) {
    for (const row of plan) {
      const result = await db.collection(row.collection).updateOne({ _id: row.id }, row.update);
      if (result.modifiedCount !== 1) throw new Error(`Expected one migrated record in ${row.collection}`);
      report.changed[row.collection] += 1;
      report.changed.total += 1;
    }
    if (plan.length) report.collectionsWritten = ['problems', 'dbproblems'];
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await mongoose.disconnect();
}
