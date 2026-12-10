import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { loadSkillProfile } from '@/lib/skillProfileStore';

/**
 * A student's skill profile (spec 7), computed on the server from graded work.
 *
 * Who may read it is decided by `canViewSkillProfile` in lib/access.ts, the
 * same layer every other route uses: the student themselves, a company whose
 * challenge they submitted to, a mentor of their college, or anyone when the
 * student has published it. Every refusal is the platform's generic 404, so a
 * private profile cannot be found by trying.
 *
 * Nothing is stored and nothing is cached: the numbers are recomputed per read,
 * so a profile can never be stale or written by its subject.
 */
export async function GET(_req: Request, context: { params: Promise<{ studentId: string }> }) {
  let session;
  try {
    session = await requireAuth(['student', 'mentor', 'hiring_manager', 'admin']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { studentId } = await context.params;
  await connectToDatabase();

  const outcome = await loadSkillProfile(session, studentId);
  if (!outcome.allowed) {
    return NextResponse.json({ success: false, error: 'Profile not found.' }, { status: outcome.status ?? 404 });
  }

  return NextResponse.json({
    success: true,
    student: outcome.student,
    isOwner: outcome.isOwner === true,
    profile: outcome.profile,
  });
}
