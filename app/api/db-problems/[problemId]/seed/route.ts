import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/mongodb';
import DbProblem from '@/models/dbProblem';
import { requireAuth, AuthError } from '@/lib/auth';
import { canUseDbProblem, DB_PROBLEM_ACCESS_FIELDS, toAccessProblem, type AccessUser } from '@/lib/access';
import { checkClassMembership, checkShareUnlock } from '@/lib/accessUtils';
import { scheduleRefusal } from '@/lib/challengeSchedule';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ problemId: string }> }
) {
  let session;
  try { session = await requireAuth(['student']); }
  catch (err) { if (err instanceof AuthError) return err; throw err; }
  const { problemId } = await params;
  if (!Types.ObjectId.isValid(problemId)) return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  await connectToDatabase();
  const problem = await DbProblem.findById(problemId).select(`dbType schemaDefinition opensAt closesAt ${DB_PROBLEM_ACCESS_FIELDS}`).lean() as any;
  if (!problem) return NextResponse.json({ success: false, error: 'Database problem not found.' }, { status: 404 });

  // Access check
  const user: AccessUser = {
    userId: session.userId,
    role: session.role,
    collegeId: session.collegeId,
    companyId: session.companyId,
    emailVerified: session.emailVerified,
    emailVerificationLegacy: session.emailVerificationLegacy,
  };

  const accessResult = await canUseDbProblem(user, toAccessProblem(problem), checkClassMembership, checkShareUnlock);
  if (!accessResult.allowed) {
    const status = accessResult.status ?? 404;
    const body = accessResult.body ?? { success: false, error: 'Database problem not found.' };
    return NextResponse.json(body, { status });
  }

  const outsideWindow = scheduleRefusal(problem, 'run');
  if (outsideWindow) return NextResponse.json(outsideWindow.body, { status: outsideWindow.status });

  return NextResponse.json({ success: true, seed: { dbType: problem.dbType, schemaDefinition: problem.schemaDefinition } });
}
