import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import TestSession from '@/models/testSession';
import Problem from '@/models/problem';
import { studentCanAccessProblem, enabledLanguagesFor } from '@/lib/challengeWorkspace';

export const runtime = 'nodejs';

// PATCH — Save draft code for an active timed test
export async function PATCH(request: Request) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  try {
    const body = await readJson(request); if (body instanceof Response) return body;
    const { problemId, draftCode, language } = body;

    if (!problemId) {
      return NextResponse.json({ success: false, error: 'problemId is required.' }, { status: 400 });
    }

    await connectToDatabase();

    const problem = await Problem.findById(problemId).lean() as any;
    if (!problem || (problem.classId && !await studentCanAccessProblem(problem, session.userId, session.collegeId, session.emailVerified)) ||
      (problem.problemFormat === 'coding' && !await studentCanAccessProblem(problem, session.userId, session.collegeId, session.emailVerified))) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    if (problem.problemFormat === 'coding' && (!language || !enabledLanguagesFor(problem).includes(language))) {
      return NextResponse.json({ success: false, code: 'LANGUAGE_NOT_ENABLED', error: 'This language is not enabled for the challenge.' }, { status: 400 });
    }

    const testSession = await TestSession.findOne({
      problemId,
      studentId: session.userId,
      status: 'active',
    });

    if (!testSession) {
      return NextResponse.json({ success: false, error: 'No active test session found.' }, { status: 404 });
    }

    // Allow draft saves even slightly past deadline — the submission endpoint enforces the real cutoff
    testSession.draftCode = typeof draftCode === 'string' ? draftCode : '';
    if (problem.problemFormat === 'coding') testSession.draftLanguage = language;
    testSession.lastDraftSavedAt = new Date();
    await testSession.save();

    return NextResponse.json({ success: true, savedAt: testSession.lastDraftSavedAt });
  } catch (err: any) {
    console.error('Failed to save test draft:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error.' }, { status: 500 });
  }
}
