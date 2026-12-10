import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { Types } from 'mongoose';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/mongodb';
import DbProblem from '@/models/dbProblem';
import { requireAuth, AuthError } from '@/lib/auth';
import { canUseDbProblem, DB_PROBLEM_ACCESS_FIELDS, toAccessProblem, type AccessUser } from '@/lib/access';
import { checkShareUnlock } from '@/lib/accessUtils';
import { gradeMongoQuery } from '@/lib/dbSandbox';
import { allowRunAttempt } from '@/lib/recoveryRateLimit';
import { scheduleRefusal } from '@/lib/challengeSchedule';

export const runtime = 'nodejs';
const previewSchema = z.object({ query: z.string().min(1, 'Query cannot be empty.') });

export async function POST(req: Request, { params }: { params: Promise<{ problemId: string }> }) {
  let session;
  try { session = await requireAuth(['student']); }
  catch (err) { if (err instanceof AuthError) return err; throw err; }
  const { problemId } = await params;
  if (!Types.ObjectId.isValid(problemId)) return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  let payload: unknown;
  try { payload = await readJson(req); if (payload instanceof Response) return payload; } catch { return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 }); }
  const parsed = previewSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid preview query.' }, { status: 400 });
  await connectToDatabase();
  const problem = await DbProblem.findById(problemId).select(`schemaDefinition opensAt closesAt ${DB_PROBLEM_ACCESS_FIELDS}`).lean() as any;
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

  const accessResult = await canUseDbProblem(user, toAccessProblem(problem), checkShareUnlock);
  if (!accessResult.allowed) {
    const status = accessResult.status ?? 404;
    const body = accessResult.body ?? { success: false, error: 'Database problem not found.' };
    return NextResponse.json(body, { status });
  }

  const outsideWindow = scheduleRefusal(problem, 'run');
  if (outsideWindow) return NextResponse.json(outsideWindow.body, { status: outsideWindow.status });

  // A preview runs a query in the sandbox, so it takes the same per-user budget
  // as Run. The sandbox bounds how much runs at once; nothing else bounds how
  // often one student can ask, and a held-down preview would starve the lab.
  if (!await allowRunAttempt(session.userId, req)) {
    return NextResponse.json({ success: false, results: [], error: 'Too many previews. Try again shortly.' }, { status: 429 });
  }

  try {
    const result = await gradeMongoQuery({ schemaDefinition: problem.schemaDefinition, studentQuery: parsed.data.query });
    return NextResponse.json({ success: !result.error, results: result.actualResult ?? [], error: result.error ?? null }, { status: result.error ? 400 : 200 });
  } catch (err) {
    return NextResponse.json({ success: false, results: [], error: err instanceof Error ? err.message : 'Preview execution failed.' }, { status: 502 });
  }
}
