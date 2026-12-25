/**
 * Set up the company named TACET, so TACET can post the pilot problems through
 * the posting form like any other company.
 *
 *   1. Someone at TACET signs up at /signup as a company, sets their own
 *      password and verifies their email.
 *   2. An operator with database access sets MONGODB_URI and
 *      TACET_COMPANY_EMAIL=<that email> and runs, from the repo root:
 *        npm run company:tacet            # dry run: prints what it would do
 *        npm run company:tacet -- --apply # writes
 *
 * It names that account's company TACET, describes it if it has no description,
 * and approves it. TACET needs no logo upload: a company without a logo is
 * shown with the TACET logo. It never creates an
 * account and never sets a password, so there is no secret to pass around. The
 * approval goes in the approval audit trail. Output masks the email address.
 * Running it again is a no-op.
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

import { maskEmail } from '../lib/adminBootstrap.ts';
import { companyApprovalOf } from '../lib/companyApproval.ts';

export const TACET_COMPANY_NAME = 'TACET';
export const TACET_COMPANY_DESCRIPTION = 'TACET runs skill challenges that students solve and companies review.';

/** Why this account cannot become the TACET company, or null. */
export function tacetCompanyRefusal(user) {
  if (!user) return 'no account has this email: sign up as a company first';
  if (user.role !== 'hiring_manager' || !user.companyId) return 'this is not a company account';
  if (user.emailVerified !== true) return 'the email address is not verified yet';
  if (!user.passwordHash) return 'the account has no password';
  // An admin said no. Undoing that is an admin's decision, not a script's.
  if (companyApprovalOf(user) === 'rejected') return 'an admin rejected this company: approve it on the admin page';
  return null;
}

export async function runSeedTacetCompany({ argv = process.argv, env = process.env, log = console.log } = {}) {
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  const email = env.TACET_COMPANY_EMAIL?.trim().toLowerCase();
  if (!email || !email.includes('@')) throw new Error('TACET_COMPANY_EMAIL is required: the email of the company account to set up.');
  const apply = argv.includes('--apply');
  const who = maskEmail(email);

  const connection = await mongoose.createConnection(env.MONGODB_URI).asPromise();
  try {
    const users = connection.collection('users');
    const companies = connection.collection('companies');
    const user = await users.findOne(
      { email },
      { projection: { role: 1, companyId: 1, emailVerified: 1, passwordHash: 1, companyApprovalStatus: 1 } },
    );
    const refusal = tacetCompanyRefusal(user);
    if (refusal) throw new Error(`Cannot set up ${TACET_COMPANY_NAME} for ${who}: ${refusal}.`);

    const other = await companies.findOne({ name: /^tacet$/i, companyId: { $ne: user.companyId } }, { projection: { _id: 1 } });
    if (other) throw new Error(`Another company is already named ${TACET_COMPANY_NAME}. Nothing was changed.`);

    const company = await companies.findOne({ companyId: user.companyId }, { projection: { name: 1, description: 1 } });
    const rename = company?.name !== TACET_COMPANY_NAME;
    const describe = !company?.description;
    const approve = companyApprovalOf(user) !== 'approved';

    log(apply ? 'Applying.' : 'Dry run: nothing will be written. Pass --apply to write.');
    log(rename ? `  name the company of ${who} ${TACET_COMPANY_NAME}` : `  the company of ${who} is already named ${TACET_COMPANY_NAME}`);
    if (describe) log('  fill in its description, which is empty');
    log(approve ? '  approve it to post challenges' : '  it is already approved');
    if (!apply) return { applied: false, renamed: false, approved: false };

    if (rename || describe) {
      await companies.updateOne(
        { companyId: user.companyId },
        { $set: { name: TACET_COMPANY_NAME, ...(describe ? { description: TACET_COMPANY_DESCRIPTION } : {}) }, $setOnInsert: { createdBy: user._id, createdAt: new Date() } },
        { upsert: true },
      );
    }
    let approved = false;
    if (approve) {
      const decidedAt = new Date();
      // Matching on the status read above means a concurrent decision is never overwritten.
      const result = await users.updateOne(
        { _id: user._id, role: 'hiring_manager', companyApprovalStatus: user.companyApprovalStatus ?? null },
        { $set: { companyApprovalStatus: 'approved', approvedAt: decidedAt } },
      );
      approved = result.modifiedCount === 1;
      if (!approved) throw new Error('The account changed while this was running. Run it again.');
      await connection.collection('approvalaudits').insertOne({
        subjectId: user._id,
        subjectKind: 'company',
        decision: 'approve',
        fromStatus: 'pending',
        toStatus: 'approved',
        reason: null,
        decidedVia: 'bootstrap',
        decidedBy: null,
        decidedAt,
      });
    }
    log('Done.');
    return { applied: true, renamed: rename, approved };
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { default: dotenv } = await import('dotenv');
  dotenv.config({ path: '.env.local' });
  runSeedTacetCompany().catch((error) => {
    console.error(error instanceof Error ? error.message : 'seed-tacet-company failed.');
    process.exitCode = 1;
  });
}
