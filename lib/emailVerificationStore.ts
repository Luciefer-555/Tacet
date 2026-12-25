import { randomBytes } from 'node:crypto';

import User from '@/models/user';
import { getAppBaseUrl, sendVerificationEmail } from '@/lib/email';
import { hashResetToken } from '@/lib/emailSecurity';

/**
 * Emailed verification links, for every role.
 *
 * The token is random, only its hash is stored, it stops working after a day,
 * and using it is one atomic update, so it works once. A newer link replaces
 * the older one.
 */

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const TOKEN_FORMAT = /^[a-f0-9]{64}$/;

export interface VerificationRecipient {
  _id: unknown;
  email: string;
  role: string;
  profileId: string;
}

/** How long until this account may be sent another link. */
export function verificationWaitMs(user: { emailVerificationTokenIssuedAt?: Date | null }, now = Date.now()): number {
  if (!user.emailVerificationTokenIssuedAt) return 0;
  return Math.max(0, new Date(user.emailVerificationTokenIssuedAt).getTime() + RESEND_COOLDOWN_MS - now);
}

/**
 * Mail a new link, then store its hash. In that order: when the email cannot be
 * sent, an earlier link keeps working and the person may ask again at once.
 */
export async function sendVerification(
  user: VerificationRecipient,
  options: { now?: Date; send?: typeof sendVerificationEmail } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  const token = randomBytes(32).toString('hex');
  await (options.send ?? sendVerificationEmail)(user.email, `${getAppBaseUrl()}/verify-email?token=${token}`, user.role, user.profileId);
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        emailVerificationTokenHash: hashResetToken(token),
        emailVerificationTokenExpires: new Date(now.getTime() + TOKEN_TTL_MS),
        emailVerificationTokenIssuedAt: now,
      },
    },
  );
}

/** Mark the token's account verified and spend the token, or null when the token is not good. */
export async function consumeVerificationToken(token: string, now = new Date()) {
  if (!TOKEN_FORMAT.test(token)) return null;
  return User.findOneAndUpdate(
    { emailVerificationTokenHash: hashResetToken(token), emailVerificationTokenExpires: { $gt: now } },
    {
      $set: { emailVerified: true, emailVerificationTokenIssuedAt: null },
      $unset: { emailVerificationTokenHash: 1, emailVerificationTokenExpires: 1 },
    },
    { new: true },
  )
    .select('_id role profileId companyApprovalStatus')
    .lean();
}
