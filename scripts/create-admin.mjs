/**
 * Promote existing, verified accounts to admin. The one way to make the first
 * production admin; there is no route for it.
 *
 *   1. The future admin signs up at /signup (as a student or mentor), sets
 *      their own password and verifies their email.
 *   2. An operator with database access sets MONGODB_URI and
 *      ADMIN_EMAILS=<their email> and runs, from the repo root:
 *        npm run admin:create            # dry run: prints what it would do
 *        npm run admin:create -- --apply # writes
 *
 * It never creates an account and never sets a password. It promotes only
 * accounts listed in ADMIN_EMAILS whose email is verified and that have a
 * password, and records each promotion in the approval audit trail. Output
 * masks every email address. Running it again is a no-op.
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { maskEmail, parseAdminEmails, planAdminPromotion } from '../lib/adminBootstrap.ts';

export async function runCreateAdmin({ argv = process.argv, env = process.env, log = console.log } = {}) {
  const uri = env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required.');
  const emails = parseAdminEmails(env.ADMIN_EMAILS);
  const allowed = new Set(emails);
  const apply = argv.includes('--apply');

  const connection = await mongoose.createConnection(uri).asPromise();
  try {
    const users = connection.collection('users');
    const audits = connection.collection('approvalaudits');
    const found = await users
      .find({ email: { $in: emails } }, { projection: { email: 1, role: 1, emailVerified: 1, passwordHash: 1, profileId: 1 } })
      .toArray();

    const foundEmails = new Set(found.map((user) => user.email));
    const notFound = emails.filter((email) => !foundEmails.has(email)).map(maskEmail);
    let promoted = 0;

    log(apply ? 'Applying admin promotions.' : 'Dry run: nothing will be written. Pass --apply to promote.');
    for (const user of found) {
      const plan = planAdminPromotion(user, allowed);
      const who = maskEmail(user.email);
      if (plan.action === 'skip') {
        log(`  skip ${who}: ${plan.reason}`);
        continue;
      }
      if (!apply) {
        log(`  would promote ${who} (now ${user.role})`);
        continue;
      }
      // Matching on the role read above means a concurrent run cannot promote twice.
      const result = await users.updateOne({ _id: user._id, role: user.role }, { $set: { role: 'admin' } });
      if (result.modifiedCount !== 1) {
        log(`  skip ${who}: changed while running`);
        continue;
      }
      await audits.insertOne({
        subjectId: user._id,
        subjectKind: 'admin',
        decision: 'promote_admin',
        fromStatus: user.role,
        toStatus: 'admin',
        reason: null,
        decidedVia: 'bootstrap',
        decidedBy: null,
        decidedAt: new Date(),
      });
      promoted += 1;
      log(`  promoted ${who} (was ${user.role})`);
    }
    for (const who of notFound) log(`  not found ${who}: sign up first, then run this again`);
    log(`${apply ? 'Promoted' : 'Would promote'}: ${apply ? promoted : found.filter((user) => planAdminPromotion(user, allowed).action === 'promote').length}.`);
    return { applied: apply, promoted, notFound };
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { default: dotenv } = await import('dotenv');
  dotenv.config({ path: '.env.local' });
  runCreateAdmin().catch((error) => {
    console.error(error instanceof Error ? error.message : 'create-admin failed.');
    process.exitCode = 1;
  });
}
