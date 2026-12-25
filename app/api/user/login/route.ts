import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { z } from 'zod';
import bcrypt from 'bcryptjs';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import { createSession, setSessionCookie } from '@/lib/auth';
import { companyApprovalOf } from '@/lib/companyApproval';
import { allowLoginAttempt, clearLoginFailures, recordLoginFailure } from '@/lib/recoveryRateLimit';

export const runtime = 'nodejs';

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
    if (!user) {
      await recordLoginFailure(loginKey, request);
      return NextResponse.json(
        { success: false, error: 'We could not find a matching profile for those credentials.' },
        { status: 404 },
      );
    }

    if (!user.passwordHash) {
      return NextResponse.json(
        { success: false, error: 'Password authentication is not enabled for this account yet. Please reset your password.' },
        { status: 400 },
      );
    }

    const isValidPassword = await bcrypt.compare(password, user.passwordHash);
    if (!isValidPassword) {
      await recordLoginFailure(loginKey, request);
      return NextResponse.json(
        { success: false, error: 'Incorrect password. Please try again or reset your password.' },
        { status: 401 },
      );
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
