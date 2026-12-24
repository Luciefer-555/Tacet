/**
 * Carrying out a deletion plan (lib/dataRetention) against the database.
 *
 * Separated from the policy so the policy can be tested without a connection,
 * and separated from the route so the route holds authorization and nothing
 * else.
 */

import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

import { deletionPlan, deletionSummary, type DeletionResult } from '@/lib/dataRetention';
import User from '@/models/user';
import DeletionRecord from '@/models/deletionRecord';

// Importing every model the plan names, so they are registered on the
// connection before the plan looks them up.
import '@/models/submission';
import '@/models/dbSubmission';
import '@/models/problemUnlock';
import '@/models/hintRound';
import '@/models/aiRound';
import '@/models/integrityLog';
import '@/models/explainSession';
import '@/models/testSession';
import '@/models/variantInstance';
import '@/models/injectionAttempt';
import '@/models/userProgress';

/**
 * Whether this password belongs to this account.
 *
 * A session cookie is enough to read; it is not enough to erase. A stolen or
 * borrowed session must not be able to delete somebody's work, so deletion
 * asks for the password again.
 */
export async function passwordMatches(userId: string, password: string): Promise<boolean> {
  const user = await User.findById(userId).select('passwordHash').lean() as { passwordHash?: string } | null;
  if (!user?.passwordHash) return false;
  return bcrypt.compare(password, user.passwordHash);
}

/**
 * Delete everything the plan covers, account row last.
 *
 * Last on purpose: a run interrupted halfway leaves an account that can be
 * found and swept again, rather than orphaned rows with nothing to find them
 * by.
 */
export async function deleteStudentData(studentId: string, reason: 'request' | 'retention' = 'request') {
  const plan = deletionPlan(studentId);
  if (plan.length === 0) return null;

  const results: DeletionResult[] = [];
  for (const step of plan) {
    const model = mongoose.models[step.model];
    if (!model) throw new Error(`Model ${step.model} is not registered.`);
    const outcome = await model.deleteMany(step.filter);
    results.push({ model: step.model, field: step.field, deleted: outcome.deletedCount ?? 0 });
  }
  const summary = deletionSummary(results);

  // A tally with nobody in it, so the pilot can report how many students asked
  // for their data back without keeping a record of which ones did.
  await DeletionRecord.create({ reason, documentsDeleted: summary.documentsDeleted, deletedAt: new Date() });

  return summary;
}
