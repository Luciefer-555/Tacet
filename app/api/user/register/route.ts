import { after, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';

import { connectToDatabase } from '@/lib/mongodb';
import { syncStudentNode } from '@/lib/graphSync';
import { allowRegistrationAttempt } from '@/lib/recoveryRateLimit';
import { registerSchema } from '@/lib/registrationSecurity';
import { signUp } from '@/lib/signupStore';
import { ageGateRefusal } from '@/lib/ageGate';

export const runtime = 'nodejs';

const CHECK_INBOX = 'Check your inbox. If this address can be used, we have sent it a link that works once and expires in 24 hours.';

/**
 * The one answer to a signup for each role, whether or not the email or phone
 * already has an account. No session and no Profile ID: either would say that
 * the account is new.
 */
const SIGNUP_ANSWERS = {
  student: CHECK_INBOX,
  mentor: `${CHECK_INBOX} A person at Tacet approves each mentor by hand before they can post.`,
  hiring_manager: `${CHECK_INBOX} After you open it, a person at Tacet reviews your company by hand before you can post.`,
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

    after(async () => {
      try {
        const { created, sendMail } = await signUp({ username, role, collegeId, collegeName, email: normalizedEmail, phone, password, skills });
        if (created?.role === 'student') {
          // Write-through: sync student to Neo4j graph (best-effort)
          syncStudentNode(created).catch(() => console.error('Neo4j graph sync failed for a new student.'));
        }
        await sendMail();
      } catch {
        // The error may quote the email or phone, so it is not logged.
        console.error('A signup could not be completed, or its email could not be delivered.');
      }
    });
    return NextResponse.json({ success: true, checkEmail: true, message: SIGNUP_ANSWERS[role] });
  } catch {
    // A database error can quote the email or phone it clashed on: neither log nor return it.
    console.error('Registration could not be completed.');
    return NextResponse.json({ success: false, error: 'We could not create the account. Please try again.' }, { status: 500 });
  }
}
