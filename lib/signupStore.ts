import bcrypt from 'bcryptjs';

import CollegeCommunity from '@/models/collegeCommunity';
import Company from '@/models/company';
import User from '@/models/user';
import { adultVerification } from '@/lib/ageGate';
import { sendSignupNoticeEmail, type SignupNotice } from '@/lib/email';
import { sendVerification, verificationWaitMs } from '@/lib/emailVerificationStore';
import { companyIdForRegistration } from '@/lib/registrationSecurity';
import { generateUniqueProfileId } from '@/lib/uniqueProfileId';

export interface Signup {
  username: string;
  role: 'student' | 'hiring_manager' | 'mentor';
  collegeId: string;
  /** For a company, the company's name. */
  collegeName: string;
  email: string;
  phone: string;
  password: string;
  skills: string[];
}

interface SignupMail {
  verification: typeof sendVerification;
  notice: typeof sendSignupNoticeEmail;
}

/** Why an account cannot be made from these details, or null when it can. */
async function conflict(email: string, phone: string): Promise<SignupNotice | null> {
  const existing = await User.find({ $or: [{ email }, { phone }] }).select('email').limit(2).lean();
  if (existing.length === 0) return null;
  return existing.some((user) => user.email === email) ? 'existing_account' : 'details_in_use';
}

/** Add a new student or mentor to their college. The account exists by now, so a failure must not stop its email. */
async function joinCollege({ collegeId, collegeName, profileId }: { collegeId: string; collegeName: string; profileId: string }) {
  try {
    await CollegeCommunity.updateOne(
      { collegeId },
      { $setOnInsert: { posts: [] }, $addToSet: { members: profileId }, $set: { collegeName } },
      { upsert: true },
    );
  } catch {
    console.error('A new account could not be added to its college community.');
  }
}

/**
 * Create an account with an unverified email. A company or a mentor also waits
 * for an admin's approval.
 *
 * The route runs all of this after it has answered, so neither the words nor
 * the time taken tell the caller what already exists. Whatever happened is told
 * only to the email address, by the returned job. `created` is the new account, or
 * null when there is none.
 */
export async function signUp(
  signup: Signup,
  mail: SignupMail = { verification: sendVerification, notice: sendSignupNoticeEmail },
) {
  const { username, role, collegeId, collegeName, email, phone, password, skills } = signup;
  const known = await conflict(email, phone);
  if (known) return { created: null, sendMail: () => mail.notice(email, known) };

  const passwordHash = await bcrypt.hash(password, 12);

  const companyId = companyIdForRegistration(role);
  let user;
  try {
    user = await User.create({
      username,
      profileId: await generateUniqueProfileId(),
      collegeId: companyId ? 'CAMPUS_DEFAULT' : collegeId,
      collegeName,
      email,
      phone,
      ...adultVerification(),
      skills,
      role,
      emailVerified: false,
      ...(companyId ? { companyId, companyApprovalStatus: 'pending' as const } : {}),
      ...(role === 'mentor' ? { mentorApprovalStatus: 'pending' as const } : {}),
      passwordHash,
    });
  } catch (error) {
    // Two signups at once: the unique index let one through. Tell the other the same way.
    const raced = (error as { code?: number }).code === 11000 ? await conflict(email, phone) : null;
    if (raced) return { created: null, sendMail: () => mail.notice(email, raced) };
    throw error;
  }
  if (companyId) await Company.create({ companyId, name: collegeName, createdBy: user._id });
  else await joinCollege(user);
  return { created: user, sendMail: () => mail.verification(user) };
}

/** Mail another link if this address has an unverified account that has waited long enough. Says nothing either way. */
export async function resendVerificationTo(email: string, send: typeof sendVerification = sendVerification): Promise<void> {
  const user = await User.findOne({ email: email.toLowerCase() })
    .select('email role profileId emailVerified emailVerificationTokenIssuedAt')
    .lean();
  if (!user || user.emailVerified || verificationWaitMs(user) > 0) return;
  await send(user);
}
