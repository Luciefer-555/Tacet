import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import bcrypt from 'bcryptjs';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import Company from '@/models/company';
import CollegeCommunity from '@/models/collegeCommunity';
import { syncStudentNode } from '@/lib/graphSync';
import { createSession, createVerificationToken, setSessionCookie } from '@/lib/auth';
import { getAppBaseUrl, sendVerificationEmail } from '@/lib/email';
import { allowRegistrationAttempt } from '@/lib/recoveryRateLimit';
import { companyIdForRegistration, registerSchema } from '@/lib/registrationSecurity';
import { adultVerification, ageGateRefusal } from '@/lib/ageGate';
import { generateProfileId } from '@/lib/registrationHelpers.mjs';

export const runtime = 'nodejs';

async function generateUniqueProfileId(): Promise<string> {
  let profileId = generateProfileId();
  let attempts = 0;

  while (attempts < 10) {
    // Awaits in sequence on purpose: bounded to 10 tries and each try depends on the last.
    const exists = await User.exists({ profileId });
    if (!exists) {
      return profileId;
    }
    profileId = generateProfileId();
    attempts += 1;
  }

  throw new Error('Failed to generate a unique profile ID. Please try again.');
}

export async function POST(request: Request) {
  try {
    const payload = await readJson(request); if (payload instanceof Response) return payload;
    const parseResult = registerSchema.safeParse(payload);

    if (!parseResult.success) {
      const issue = parseResult.error.issues[0];
      return NextResponse.json({ success: false, error: issue?.message ?? 'Invalid request body' }, { status: 400 });
    }

    const { username, collegeId, collegeName, email, phone, skills, role, password } = parseResult.data;

    // The pilot admits adults only, and the check happens before anything is
    // written: a refused registration leaves no record of the person who was
    // refused. The date of birth is read here and never stored.
    const ageRefusal = ageGateRefusal(parseResult.data.dateOfBirth);
    if (ageRefusal) {
      return NextResponse.json(
        { success: false, error: ageRefusal.message, code: ageRefusal.code },
        { status: ageRefusal.status }
      );
    }

    const normalizedEmail = email.toLowerCase();
    // Reserve system identity: no one may register as the system owner
    if (normalizedEmail === 'system@tacet.internal' || normalizedEmail === 'tacet@system') {
      return NextResponse.json(
        { success: false, error: 'This email is reserved for the system owner and cannot be used for registration.' },
        { status: 403 },
      );
    }
    if (role === 'student') {
      const isCollegeEmail = /@(.*\.)?(edu|ac)(\.\w+)?$/i.test(normalizedEmail);
      if (!isCollegeEmail) {
        return NextResponse.json(
          { success: false, error: 'Please provide a valid college email address.' },
          { status: 400 },
        );
      }
    }

    if (!process.env.MONGODB_URI) {
      return NextResponse.json(
        { success: false, error: 'Database connection is not configured. Please set MONGODB_URI in your environment.' },
        { status: 503 },
      );
    }

    await connectToDatabase();

    if (!(await allowRegistrationAttempt(normalizedEmail, request))) {
      return NextResponse.json(
        { success: false, error: 'Too many registration attempts. Please try again later.' },
        { status: 429 }
      );
    }

    const existingUser = await User.findOne({ $or: [{ email: normalizedEmail }, { phone }] });
    if (existingUser) {
      return NextResponse.json({ success: false, error: 'An account with that email or phone already exists.' }, { status: 409 });
    }

    const profileId = await generateUniqueProfileId();

    const passwordHash = await bcrypt.hash(password, 12);

    const companyId = companyIdForRegistration(role);
    const user = await User.create({
      username,
      profileId,
      collegeId,
      collegeName,
      ...(companyId ? { companyId } : {}),
      email: normalizedEmail,
      phone,
      ...adultVerification(),
      skills,
      role,
      emailVerified: false,
      ...(role === 'mentor' ? { mentorApprovalStatus: 'pending' as const } : {}),
      ...(role === 'hiring_manager' ? { companyApprovalStatus: 'pending' as const } : {}),
      passwordHash,
    });

    if (companyId) {
      await Company.create({
        companyId,
        name: collegeName || 'Partner Company',
        createdBy: user._id,
      });
    }

    if (user.role === 'student' || user.role === 'hiring_manager' || user.role === 'mentor') {
      let verificationLink: string;
      let tokenIssuedAt: Date;
      try {
        tokenIssuedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
        const token = await createVerificationToken(String((user as any)._id), tokenIssuedAt);
        verificationLink = `${getAppBaseUrl()}/verify-email?token=${token}`;
        await sendVerificationEmail(user.email, verificationLink, user.role);
      } catch {
        console.error('Signup verification email could not be delivered.');
        verificationLink = '';
        tokenIssuedAt = new Date(0);
      }
      if (verificationLink) {
        user.emailVerificationTokenIssuedAt = tokenIssuedAt;
        await user.save();
      }
    }

    if ((user.role === 'student' || user.role === 'mentor') && collegeId) {
      await CollegeCommunity.findOneAndUpdate(
        { collegeId },
        {
          $setOnInsert: { posts: [] },
          $addToSet: { members: profileId },
          $set: { collegeName },
        },
        { new: true, upsert: true }
      );
    }

    // Write-through: sync student to Neo4j graph (best-effort)
    if (role === 'student') {
      syncStudentNode(user as any).catch((err) => {
        console.error('Neo4j graph sync failed for student:', err);
      });
    }

    let sessionMessage: string | undefined;
    try {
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
    } catch {
      console.error('Registration succeeded, but the signup session could not be established.');
      sessionMessage = 'Account created, but automatic sign-in failed. Please log in with your Profile ID.';
    }

    return NextResponse.json({
      success: true,
      ...(sessionMessage ? { message: sessionMessage } : {}),
      user: {
        username: user.username,
        profileId: user.profileId,
        collegeId: user.collegeId,
        collegeName: user.collegeName,
        skills: user.skills,
        role: user.role,
        ...(user.role === 'student' ? { emailVerified: Boolean(user.emailVerified) } : {}),
        ...(user.role === 'mentor' ? { mentorApprovalStatus: user.mentorApprovalStatus } : {}),
        ...(user.role === 'hiring_manager' ? { companyApprovalStatus: user.companyApprovalStatus } : {}),
        joinedAt: user.joinedAt,
        email: user.email,
      },
    });
  } catch (error) {
    console.error('Error registering user:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
