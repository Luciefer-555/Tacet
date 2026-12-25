import { after, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import bcrypt from 'bcryptjs';

import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import CollegeCommunity from '@/models/collegeCommunity';
import { syncStudentNode } from '@/lib/graphSync';
import { createSession, setSessionCookie } from '@/lib/auth';
import { sendVerification } from '@/lib/emailVerificationStore';
import { allowRegistrationAttempt } from '@/lib/recoveryRateLimit';
import { registerSchema } from '@/lib/registrationSecurity';
import { signUpCompany } from '@/lib/companySignupStore';
import { adultVerification, ageGateRefusal } from '@/lib/ageGate';
import { generateUniqueProfileId } from '@/lib/uniqueProfileId';

export const runtime = 'nodejs';

/** The one answer to every company signup, whether or not the email or phone already has an account. */
const COMPANY_SIGNUP_ANSWER = {
  success: true,
  checkEmail: true,
  message: 'Check your inbox. If this address can be used, we have sent it a link that works once and expires in 24 hours. After you open it, a person at Tacet reviews your company by hand before you can post.',
};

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

    if (role === 'hiring_manager') {
      after(async () => {
        try {
          const sendMail = await signUpCompany({ username, companyName: collegeName, email: normalizedEmail, phone, password, skills });
          await sendMail();
        } catch {
          // The error may quote the email or phone, so it is not logged.
          console.error('A company signup could not be completed, or its email could not be delivered.');
        }
      });
      return NextResponse.json(COMPANY_SIGNUP_ANSWER);
    }

    const existingUser = await User.findOne({ $or: [{ email: normalizedEmail }, { phone }] });
    if (existingUser) {
      return NextResponse.json({ success: false, error: 'An account with that email or phone already exists.' }, { status: 409 });
    }

    const profileId = await generateUniqueProfileId();

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await User.create({
      username,
      profileId,
      collegeId,
      collegeName,
      email: normalizedEmail,
      phone,
      ...adultVerification(),
      skills,
      role,
      emailVerified: false,
      ...(role === 'mentor' ? { mentorApprovalStatus: 'pending' as const } : {}),
      passwordHash,
    });

    try {
      await sendVerification(user);
    } catch {
      console.error('Signup verification email could not be delivered.');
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
        joinedAt: user.joinedAt,
        email: user.email,
      },
    });
  } catch {
    // A database error can quote the email or phone it clashed on: neither log nor return it.
    console.error('Registration could not be completed.');
    return NextResponse.json({ success: false, error: 'We could not create the account. Please try again.' }, { status: 500 });
  }
}
