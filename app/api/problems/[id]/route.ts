import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import { requireAuth, AuthError } from '@/lib/auth';
import { getStudentProblemScope } from '@/lib/studentProblemVisibility';
import { studentCanAccessProblem, enabledLanguagesFor } from '@/lib/challengeWorkspace';
import { studentEmailVerificationGate } from '@/lib/emailVerificationGate';

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireAuth(['student', 'hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;

  if (!Types.ObjectId.isValid(id)) {
    return NextResponse.json({ success: false, error: 'Invalid problem ID format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();

    if (session.role === 'mentor' && !session.collegeId) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    if (session.role === 'hiring_manager' && !session.companyId) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    const scope = session.role === 'student'
      ? await getStudentProblemScope(session.userId, session.collegeId, session.emailVerified)
      : session.role === 'mentor'
        ? { postedBy: new Types.ObjectId(session.userId), postedByRole: 'mentor', collegeId: session.collegeId }
        : { companyId: session.companyId };
    const problem = await Problem.findOne({ _id: id, ...scope }).lean();
    const unlockedProblem = session.role === 'student' ? await Problem.findById(id).lean() : null;
    const p = (problem ?? (unlockedProblem && (unlockedProblem.visibility === 'open' || await studentCanAccessProblem(unlockedProblem, session.userId, session.collegeId, session.emailVerified)) ? unlockedProblem : null)) as any;
    if (!p || (session.role === 'student' && p.problemFormat === 'coding' && p.visibility !== 'open' && !await studentCanAccessProblem(p, session.userId, session.collegeId, session.emailVerified))) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    // Unverified students cannot access open (public practice) problems
    if (session.role === 'student' && p.visibility === 'open') {
      const gate = studentEmailVerificationGate(session.role, session.emailVerified, session.emailVerificationLegacy);
      if (!gate.allowed) {
        return NextResponse.json(gate.body, { status: gate.status });
      }
    }

    // Students only see non-hidden test cases
    const testCases = session.role === 'student'
      ? (p.testCases ?? []).filter((tc: any) => !tc.hidden)
      : p.testCases ?? [];

    return NextResponse.json({
      success: true,
      problem: {
        _id: p._id,
        title: p.title,
        description: p.description,
        difficulty: p.difficulty,
        status: p.status,
        visibility: p.visibility ?? 'restricted',
        sourceUrl: p.sourceUrl ?? null,
        sourceLicence: p.sourceLicence ?? null,
        sourceCompany: p.sourceCompany ?? null,
        hintsEnabled: Boolean(p.hintsEnabled),
        problemFormat: p.problemFormat ?? 'open_ended',
        language: p.language ?? null,
        enabledLanguages: p.problemFormat === 'coding' ? enabledLanguagesFor(p) : undefined,
        starterCode: p.problemFormat === 'coding' ? p.starterCode ?? {} : undefined,
        gradingMode: p.gradingMode,
        functionName: p.functionName,
        parameters: p.parameters,
        returnType: p.returnType,
        testCases,
        requiredSkills: p.requiredSkills ?? [],
      },
    });
  } catch (error) {
    console.error('Error fetching problem:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch problem.' }, { status: 500 });
  }
}
