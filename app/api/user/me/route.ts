import { NextResponse } from 'next/server';
import { z } from 'zod';

import { COOKIE_NAME, getSession } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { deleteStudentData, passwordMatches } from '@/lib/dataRetentionStore';

export async function GET() {
  const session = await getSession();

  if (!session) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  return NextResponse.json({
    success: true,
    user: {
      userId: session.userId,
      profileId: session.profileId,
      username: session.username,
      role: session.role,
      collegeId: session.collegeId,
      companyId: session.companyId,
      emailVerified: session.emailVerified,
      mentorApprovalStatus: session.role === 'mentor' ? session.mentorApprovalStatus : undefined,
      companyApprovalStatus: session.role === 'hiring_manager' ? session.companyApprovalStatus : undefined,
    },
  });
}

const deleteSchema = z.object({ password: z.string().min(1, 'Your password is required.') }).strict();

/**
 * A student deletes their own account and everything it holds.
 *
 * Only a student: a mentor or a company account is part of a college's or a
 * company's record and is removed by an admin, not by itself.
 *
 * The password is asked for again. A session cookie is enough to read an
 * account; it is not enough to erase one, and a borrowed or stolen session
 * must not be able to destroy somebody's work. The refusal is the same
 * whatever is wrong with the password, so this cannot be used to test one.
 */
export async function DELETE(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }
  if (session.role !== 'student') {
    return NextResponse.json(
      { success: false, error: 'Only a student account can be deleted this way. Ask an administrator.' },
      { status: 403 }
    );
  }

  const body = await readJson(request, 2 * 1024);
  if (body instanceof Response) return body;
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Your password is required.' },
      { status: 400 }
    );
  }

  await connectToDatabase();
  if (!(await passwordMatches(session.userId, parsed.data.password))) {
    return NextResponse.json({ success: false, error: 'Incorrect password.' }, { status: 403 });
  }

  const summary = await deleteStudentData(session.userId);
  if (!summary) {
    return NextResponse.json({ success: false, error: 'Account not found.' }, { status: 404 });
  }

  // The session cookie is cleared, so the browser is not left holding a
  // credential for an account that no longer exists.
  const response = NextResponse.json({ success: true, deleted: summary });
  response.cookies.set(COOKIE_NAME, '', { httpOnly: true, path: '/', maxAge: 0 });
  return response;
}
