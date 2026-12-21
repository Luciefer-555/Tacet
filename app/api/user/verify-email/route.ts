import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { z } from 'zod';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import { verifyVerificationToken } from '@/lib/auth';
import { allowTokenAttempt } from '@/lib/recoveryRateLimit';

const verifySchema = z.object({
  token: z.string().min(1, 'Verification token is required'),
});

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await readJson(req); if (payload instanceof Response) return payload;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parseResult = verifySchema.safeParse(payload);
  if (!parseResult.success) {
    return NextResponse.json(
      { success: false, error: parseResult.error.issues[0]?.message ?? 'Invalid request body.' },
      { status: 400 }
    );
  }

  const { token } = parseResult.data;

  try {
    await connectToDatabase();

    if (!(await allowTokenAttempt('verify-email', req))) {
      return NextResponse.json(
        { success: false, error: 'Too many verification attempts. Please open the link again later.' },
        { status: 429 }
      );
    }

    const decoded = await verifyVerificationToken(token);
    if (!decoded) {
      return NextResponse.json(
        { success: false, error: 'This verification link is invalid or has expired.' },
        { status: 400 }
      );
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      return NextResponse.json({ success: false, error: 'User not found.' }, { status: 404 });
    }

    if (!decoded.iat || !user.emailVerificationTokenIssuedAt
      || user.emailVerificationTokenIssuedAt.getTime() !== decoded.iat * 1000) {
      return NextResponse.json(
        { success: false, error: 'This verification link is invalid or has expired.' },
        { status: 400 }
      );
    }

    if (user.emailVerified) {
      user.emailVerificationTokenIssuedAt = null;
      await user.save();
      return NextResponse.json({ success: true, message: 'Email already verified.' });
    }

    user.emailVerified = true;
    user.emailVerificationTokenIssuedAt = null;
    await user.save();

    return NextResponse.json({ success: true, message: 'Email verified successfully.' });
  } catch (error) {
    console.error('Error verifying email:', error);
    return NextResponse.json({ success: false, error: 'Failed to verify email.' }, { status: 500 });
  }
}
