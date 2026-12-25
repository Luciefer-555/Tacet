import bcrypt from 'bcryptjs';

import Company from '@/models/company';
import User from '@/models/user';
import { adultVerification } from '@/lib/ageGate';
import { sendCompanySignupNoticeEmail, type CompanySignupNotice } from '@/lib/email';
import { sendVerification, verificationWaitMs } from '@/lib/emailVerificationStore';
import { companyIdForRegistration } from '@/lib/registrationSecurity';
import { generateUniqueProfileId } from '@/lib/uniqueProfileId';

export interface CompanySignup {
  username: string;
  companyName: string;
  email: string;
  phone: string;
  password: string;
  skills: string[];
}

interface CompanySignupMail {
  verification: typeof sendVerification;
  notice: typeof sendCompanySignupNoticeEmail;
}

/** Why an account cannot be made from these details, or null when it can. */
async function conflict(email: string, phone: string): Promise<CompanySignupNotice | null> {
  const existing = await User.find({ $or: [{ email }, { phone }] }).select('email').limit(2).lean();
  if (existing.length === 0) return null;
  return existing.some((user) => user.email === email) ? 'existing_account' : 'details_in_use';
}

/**
 * Create a company account that cannot be used yet: its email is unverified
 * and an admin has not approved it.
 *
 * The caller learns nothing about what already exists. Whatever happened is
 * told only to the email address, by the returned job, which the route runs
 * after it has answered so that neither the body nor the time taken differs.
 */
export async function signUpCompany(
  signup: CompanySignup,
  mail: CompanySignupMail = { verification: sendVerification, notice: sendCompanySignupNoticeEmail },
): Promise<() => Promise<void>> {
  const { username, companyName, email, phone, password, skills } = signup;
  // Before the lookup, so an address already in use takes as long as a new one.
  const passwordHash = await bcrypt.hash(password, 12);

  const known = await conflict(email, phone);
  if (known) return () => mail.notice(email, known);

  const companyId = companyIdForRegistration('hiring_manager');
  let user;
  try {
    user = await User.create({
      username,
      profileId: await generateUniqueProfileId(),
      collegeId: 'CAMPUS_DEFAULT',
      collegeName: companyName,
      companyId,
      email,
      phone,
      ...adultVerification(),
      skills,
      role: 'hiring_manager',
      emailVerified: false,
      companyApprovalStatus: 'pending',
      passwordHash,
    });
  } catch (error) {
    // Two signups at once: the unique index let one through. Tell the other the same way.
    const raced = (error as { code?: number }).code === 11000 ? await conflict(email, phone) : null;
    if (raced) return () => mail.notice(email, raced);
    throw error;
  }
  await Company.create({ companyId, name: companyName, createdBy: user._id });
  return () => mail.verification(user);
}

/** Mail another link if this address has an unverified account that has waited long enough. Says nothing either way. */
export async function resendVerificationTo(email: string, send: typeof sendVerification = sendVerification): Promise<void> {
  const user = await User.findOne({ email: email.toLowerCase() })
    .select('email role profileId emailVerified emailVerificationTokenIssuedAt')
    .lean();
  if (!user || user.emailVerified || verificationWaitMs(user) > 0) return;
  await send(user);
}
