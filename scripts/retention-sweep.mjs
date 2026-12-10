#!/usr/bin/env node
/**
 * Retention sweep: find accounts idle longer than the retention window, and —
 * only when told to twice — delete them.
 *
 * DRY RUN BY DEFAULT. Without --apply nothing is written: the script connects,
 * counts, prints the plan and exits. Deleting needs both --apply and
 * --yes-delete-student-data, because the first flag is easy to type by habit
 * and the second is not.
 *
 *   node scripts/retention-sweep.mjs                 # dry run, prints the plan
 *   node scripts/retention-sweep.mjs --days 400      # a different window, dry
 *   node scripts/retention-sweep.mjs --apply --yes-delete-student-data
 *
 * MONGODB_URI is required and has no fallback, so this can never quietly point
 * at a default database.
 */

import mongoose from 'mongoose';

import {
  RETENTION_MONTHS,
  UNTOUCHED_BY_DELETION,
  deletionPlan,
  deletionSummary,
  isPastRetention,
  lastActivityOf,
  retentionCutoff,
} from '../lib/dataRetention.ts';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
};

const dryRun = !has('--apply');
const confirmed = has('--yes-delete-student-data');
const limit = Number(valueOf('--limit') ?? 0) || 0;

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not set. This script has no default connection string on purpose.');
  process.exit(1);
}

if (!dryRun && !confirmed) {
  console.error(
    'Refusing to delete. --apply says you mean to write; --yes-delete-student-data says you mean this database.'
  );
  process.exit(1);
}

const now = new Date();
const cutoff = retentionCutoff(now);

console.log(`Retention window: ${RETENTION_MONTHS} months. Anything idle since before ${cutoff.toISOString()} is past it.`);
console.log(dryRun ? 'DRY RUN: nothing will be written.' : 'APPLY: matching accounts will be deleted.');

await mongoose.connect(uri);

const { default: User } = await import('../models/user.ts');
const { default: Submission } = await import('../models/submission.ts');

// Students only. A mentor or a company account is not covered by this policy.
const students = await User.find({ role: 'student' })
  .select('_id username joinedAt loggedOutAt')
  .lean();

const expired = [];
for (const student of students) {
  // The student's own most recent submission counts as activity, so somebody
  // who solved a challenge and never logged out again is not swept away.
  const latest = await Submission.findOne({ studentId: student._id })
    .select('submittedAt')
    .sort({ submittedAt: -1 })
    .lean();

  const activity = {
    joinedAt: student.joinedAt,
    loggedOutAt: student.loggedOutAt,
    lastSubmissionAt: latest?.submittedAt ?? null,
  };

  if (isPastRetention(activity, now)) {
    expired.push({ id: String(student._id), lastActivity: lastActivityOf(activity) });
  }
}

const selected = limit > 0 ? expired.slice(0, limit) : expired;

console.log(`\n${students.length} student account(s) examined; ${expired.length} past the window.`);
if (limit > 0 && expired.length > limit) console.log(`--limit ${limit}: acting on the first ${limit}.`);

// Identities are never printed. The id is enough to act on and enough to audit,
// and a sweep log is not a place to put a student's name.
for (const account of selected) {
  console.log(`  ${account.id}  last activity ${account.lastActivity?.toISOString() ?? 'unknown'}`);
}

const results = [];
for (const account of selected) {
  for (const step of deletionPlan(account.id)) {
    const model = mongoose.models[step.model];
    if (!model) {
      console.error(`  model ${step.model} is not registered; run this through the app's model imports.`);
      continue;
    }
    if (dryRun) {
      const count = await model.countDocuments(step.filter);
      results.push({ ...step, deleted: count });
    } else {
      const outcome = await model.deleteMany(step.filter);
      results.push({ ...step, deleted: outcome.deletedCount ?? 0 });
    }
  }
}

const summary = deletionSummary(results);

// A tally with nobody in it, written only on a real run: a dry run must leave
// no trace, or the pilot's deletion count would report deletions that never
// happened.
if (!dryRun && selected.length > 0) {
  const { default: DeletionRecord } = await import('../models/deletionRecord.ts');
  await DeletionRecord.create({
    reason: 'retention',
    documentsDeleted: summary.documentsDeleted,
    deletedAt: new Date(),
  });
}
console.log(
  `\n${dryRun ? 'Would delete' : 'Deleted'} ${summary.documentsDeleted} document(s) across ${summary.collectionsTouched} collection(s).`
);
console.log('Left untouched by design:');
for (const entry of UNTOUCHED_BY_DELETION) console.log(`  ${entry.model}: ${entry.reason}`);

await mongoose.disconnect();
process.exit(0);
