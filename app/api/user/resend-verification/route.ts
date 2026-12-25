import { after, NextResponse } from 'next/server';
import { z } from 'zod';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import { requireAuth, AuthError } from '@/lib/auth';
import { sendVerification, verificationWaitMs } from '@/lib/emailVerificationStore';
import { allowVerificationResend } from '@/lib/recoveryRateLimit';
import { resendVerificationTo } from '@/lib/companySignupStore';
import { readBoundedBody } from '@/lib/http';

const RATE_LIMITED = { success: false, error: 'Too many verification requests. Please try again later.', code: 'EMAIL_RESEND_RATE_LIMITED' };

// An address instead of a session: a company has no session until it has verified.
const byEmailSchema = z.object({ email: z.string().email('Enter a valid email address.') });

/** The address in the body, if there is one, or the response that refuses the body. */
async function requestedEmail(req: Request): Promise<string | null | Response> {
  const bytes = await readBoundedBody(req, 2 * 1024);
  if (bytes instanceof Response) return bytes;
  const text = new TextDecoder().decode(bytes).trim();
  if (!text) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || !('email' in body)) return null;
  const parsed = byEmailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Enter a valid email address.' }, { status: 400 });
  }
  return parsed.data.email.toLowerCase();
}

export async function POST(req: Request) {
  const email = await requestedEmail(req);
  if (email instanceof Response) return email;
  if (email) {
    try {
      await connectToDatabase();
      if (!(await allowVerificationResend(req, email))) return NextResponse.json(RATE_LIMITED, { status: 429 });
      // Looked up and sent after the answer, so neither its words nor its timing say whether the account exists.
      after(async () => {
        try {
          await resendVerificationTo(email);
        } catch {
          console.error('Verification email delivery failed.');
        }
      });
      return NextResponse.json({ success: true, message: 'If that address has an account that still needs verifying, a new link is on its way.' });
    } catch {
      console.error('Verification email request could not be processed.');
      return NextResponse.json({ success: false, error: 'Failed to resend verification email.' }, { status: 500 });
    }
  }

  let session;
  try {
    session = await requireAuth(undefined, { allowInactiveMentor: true, allowUnapprovedCompany: true });
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  try {
    await connectToDatabase();

    if (!(await allowVerificationResend(req))) {
      return NextResponse.json(RATE_LIMITED, { status: 429 });
    }

    const user = await User.findById(session.userId);
    if (!user) {
      return NextResponse.json({ success: false, error: 'User not found.' }, { status: 404 });
    }

    if (user.emailVerified) {
      return NextResponse.json({ success: false, error: 'Email is already verified.' }, { status: 400 });
    }

    const waitMs = verificationWaitMs(user);
    if (waitMs > 0) {
      return NextResponse.json(
        {
          success: false,
          error: 'Please wait a couple minutes before requesting another verification email.',
          code: 'EMAIL_RESEND_COOLDOWN',
          retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        },
        { status: 429 }
      );
    }

    await sendVerification(user);

    return NextResponse.json({ success: true, message: 'Verification email sent.' });
  } catch (_error) {
    console.error('Verification email delivery failed.');
    return NextResponse.json({ success: false, error: 'Failed to resend verification email.' }, { status: 500 });
  }
}
