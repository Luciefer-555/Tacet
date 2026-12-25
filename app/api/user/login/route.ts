import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import bcrypt from 'bcryptjs';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import { createSession, setSessionCookie } from '@/lib/auth';
import { companyApprovalOf } from '@/lib/companyApproval';
import { allowLoginAttempt, clearLoginFailures, recordLoginFailure } from '@/lib/recoveryRateLimit';

export const runtime = 'nodejs';

/**
 * The one answer when somebody cannot be signed in. A different one for an
 * unknown Profile ID would let anybody find out which IDs exist.
 */
const BAD_CREDENTIALS = { success: false, error: 'That Profile ID and password do not match. Check both and try again, or reset your password.' };

/** Compared when there is no stored password, so an unknown ID takes as long as a wrong password. */
const NO_ACCOUNT_HASH = bcrypt.hash(randomUUID(), 12);

const loginSchema = z.object({
  email: z.string().email('A valid email is required').optional(),
  profileId: z.string().trim().min(1, 'Profile ID is required'),
  collegeId: z.string().trim().optional(),
  password: z.string().min(8, 'Password is required'),
});

export async function POST(request: Request) {
  try {
    const payload = await readJson(request); if (payload instanceof Response) return payload;
    const parseResult = loginSchema.safeParse(payload);

    if (!parseResult.success) {
      const issue = parseResult.error.issues[0];
      return NextResponse.json({ success: false, error: issue?.message ?? 'Invalid credentials' }, { status: 400 });
    }

    const { email, profileId, collegeId, password } = parseResult.data;

    await connectToDatabase();
    const loginKey = email?.toLowerCase() || profileId.toLowerCase();
    if (!(await allowLoginAttempt(loginKey, request))) {
      return NextResponse.json({ success: false, error: 'Too many login attempts. Try again later.' }, { status: 429 });
    }

    if (email) {
      const normalizedEmail = email.toLowerCase();
      const isCollegeEmail = /@(.*\.)?(edu|ac)(\.\w+)?$/i.test(normalizedEmail);
      if (!isCollegeEmail && !collegeId) {
        // Optional warning for college email
      }
    }

    const query: Record<string, any> = { profileId };
    if (email) query.email = email.toLowerCase();
    if (collegeId) query.collegeId = collegeId;

    const user = await User.findOne(query);
    const isValidPassword = await bcrypt.compare(password, user?.passwordHash || await NO_ACCOUNT_HASH);
    if (!user?.passwordHash || !isValidPassword) {
      await recordLoginFailure(loginKey, request);
      return NextResponse.json(BAD_CREDENTIALS, { status: 401 });
    }

    // --- inside the success branch, after password verification passes ---
    const sessionToken = await createSession({
      userId: String((user as any)._id),
      profileId: user.profileId,
      username: user.username,
      role: user.role as any,
      emailVerified: Boolean(user.emailVerified),
      companyId: user.companyId ?? undefined,
      collegeId: user.collegeId ?? undefined,
    });
    await setSessionCookie(sessionToken);
    await clearLoginFailures(loginKey, request);

    return NextResponse.json({
      success: true,
      user: {
        username: user.username,
        role: user.role,
        ...(user.role === 'student' ? { emailVerified: Boolean(user.emailVerified) } : {}),
        ...(user.role === 'hiring_manager' ? { emailVerified: user.emailVerified === true, companyApprovalStatus: companyApprovalOf(user) } : {}),
        ...(user.role === 'mentor' ? { mentorApprovalStatus: user.mentorApprovalStatus ?? 'approved' } : {}),
      },
    });
  } catch {
    console.error('Error during user login.');
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
