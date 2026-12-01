import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/mongodb';
import DbProblem from '@/models/dbProblem';
import { requireAuth, AuthError } from '@/lib/auth';
import { canUseDbProblem, canViewProblem, AccessUser, AccessProblem } from '@/lib/access';
import { checkClassMembership, checkShareUnlock } from '@/lib/accessUtils';
import { scheduleState } from '@/lib/challengeSchedule';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ problemId: string }> }
) {
  let session;
  try {
    session = await requireAuth(['student', 'hiring_manager', 'mentor', 'admin']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await params;

  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }

  await connectToDatabase();

  const problem = await DbProblem.findById(problemId).select('+expectedResult +referenceQuery').lean() as any;

  if (!problem) {
    return NextResponse.json({ success: false, error: 'Database problem not found.' }, { status: 404 });
  }

  // Build AccessUser and AccessProblem for the access check
  const user: AccessUser = {
    userId: session.userId,
    role: session.role,
    collegeId: session.collegeId,
    companyId: session.companyId,
    emailVerified: session.emailVerified,
    emailVerificationLegacy: session.emailVerificationLegacy,
  };

  const accessProblem: AccessProblem = {
    _id: problem._id.toString(),
    problemType: problem.problemType,
    visibility: problem.visibility,
    companyId: problem.companyId,
    collegeId: problem.collegeId?.toString(),
    collegeIds: problem.collegeIds,
    postedBy: problem.postedBy?.toString(),
    postedByRole: problem.postedByRole,
    classId: problem.classId?.toString(),
    shareCode: problem.shareCode,
    shareRevokedAt: problem.shareRevokedAt,
    shareExpiresAt: problem.shareExpiresAt,
  };

  // Students: a mentor challenge needs its share code or class membership (canUseDbProblem).
  const accessResult = session.role === 'student'
    ? await canUseDbProblem(user, accessProblem, checkClassMembership, checkShareUnlock)
    : canViewProblem(user, accessProblem);
  if (!accessResult.allowed) {
    const status = accessResult.status ?? 404;
    const body = accessResult.body ?? { success: false, error: 'Database problem not found.' };
    return NextResponse.json(body, { status });
  }

  const isPoster = problem.postedBy?.toString() === session.userId;

  // Student: problem statement only — NEVER expectedResult or referenceQuery
  if (session.role === 'student') {
    const schedule = scheduleState(problem);
    const locked = schedule === 'not_open';
    return NextResponse.json({
      success: true,
      problem: {
        _id: problem._id,
        title: problem.title,
        description: locked ? '' : problem.description,
        difficulty: problem.difficulty,
        dbType: problem.dbType,
        schemaDefinition: locked ? '' : problem.schemaDefinition,
        opensAt: problem.opensAt ?? null,
        closesAt: problem.closesAt ?? null,
        locked,
        closed: schedule === 'closed',
        resultComparisonMode: problem.resultComparisonMode,
        status: problem.status,
        problemType: problem.problemType,
        postedByRole: problem.postedByRole,
        createdAt: problem.createdAt,
      },
    });
  }

  // Owning hiring manager / mentor / admin gets expectedResult and referenceQuery
  return NextResponse.json({
    success: true,
    problem: {
      _id: problem._id,
      title: problem.title,
      description: problem.description,
      difficulty: problem.difficulty,
      dbType: problem.dbType,
      schemaDefinition: problem.schemaDefinition,
      resultComparisonMode: problem.resultComparisonMode,
      status: problem.status,
      expectedResult: problem.expectedResult,
      referenceQuery: problem.referenceQuery,
      problemType: problem.problemType,
      postedByRole: problem.postedByRole,
      createdAt: problem.createdAt,
    },
  });
}
