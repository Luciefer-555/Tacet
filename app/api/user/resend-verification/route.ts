import { NextResponse } from 'next/server';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import { requireAuth, AuthError, createVerificationToken } from '@/lib/auth';
import { getAppBaseUrl, sendVerificationEmail } from '@/lib/email';
import { allowVerificationResend } from '@/lib/recoveryRateLimit';

const RESEND_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes
export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(undefined, { allowInactiveMentor: true });
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  try {
    await connectToDatabase();

    if (!(await allowVerificationResend(req))) {
      return NextResponse.json(
        { success: false, error: 'Too many verification requests. Please try again later.', code: 'EMAIL_RESEND_RATE_LIMITED' },
        { status: 429 }
      );
    }

    const user = await User.findById(session.userId);
    if (!user) {
      return NextResponse.json({ success: false, error: 'User not found.' }, { status: 404 });
    }

    if (user.emailVerified) {
      return NextResponse.json({ success: false, error: 'Email is already verified.' }, { status: 400 });
    }

    if (
      user.emailVerificationTokenIssuedAt &&
      Date.now() - new Date(user.emailVerificationTokenIssuedAt).getTime() < RESEND_COOLDOWN_MS
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Please wait a couple minutes before requesting another verification email.',
          code: 'EMAIL_RESEND_COOLDOWN',
          retryAfterSeconds: Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - new Date(user.emailVerificationTokenIssuedAt).getTime())) / 1000)),
        },
        { status: 429 }
      );
    }

    const tokenIssuedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    const token = await createVerificationToken(String((user as any)._id), tokenIssuedAt);
    const verificationLink = `${getAppBaseUrl()}/verify-email?token=${token}`;

    await sendVerificationEmail(user.email, verificationLink);

    user.emailVerificationTokenIssuedAt = tokenIssuedAt;
    await user.save();

    return NextResponse.json({ success: true, message: 'Verification email sent.' });
  } catch (_error) {
    console.error('Verification email delivery failed.');
    return NextResponse.json({ success: false, error: 'Failed to resend verification email.' }, { status: 500 });
  }
}
