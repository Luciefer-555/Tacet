import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { z } from 'zod';

import { connectToDatabase } from '@/lib/mongodb';
import { consumeVerificationToken } from '@/lib/emailVerificationStore';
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

    // One answer for every bad token: unknown, used, replaced or expired.
    const user = await consumeVerificationToken(token);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'This verification link is invalid or has expired.' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Email verified successfully.',
      // A company learns its Profile ID by proving it owns the address.
      ...(user.role === 'hiring_manager' ? { role: user.role, profileId: user.profileId } : {}),
    });
  } catch {
    console.error('Email verification could not be processed.');
    return NextResponse.json({ success: false, error: 'Failed to verify email.' }, { status: 500 });
  }
}
