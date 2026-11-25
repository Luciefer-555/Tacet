import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { Types } from 'mongoose';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/mongodb';
import DbProblem from '@/models/dbProblem';
import { requireAuth, AuthError } from '@/lib/auth';
import { canViewProblem, AccessUser, AccessProblem } from '@/lib/access';
import { gradeMongoQuery } from '@/lib/dbSandbox';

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
  const problem = await DbProblem.findById(problemId).select('schemaDefinition collegeIds').lean() as { _id: Types.ObjectId; schemaDefinition: string; collegeIds?: string[] } | null;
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

  const accessProblem: AccessProblem = {
    _id: problem._id.toString(),
    problemType: 'company',
    visibility: 'restricted',
    companyId: undefined,
    collegeId: undefined,
    collegeIds: problem.collegeIds,
    postedBy: undefined,
    postedByRole: undefined,
    classId: undefined,
    shareCode: undefined,
    shareRevokedAt: undefined,
    shareExpiresAt: undefined,
  };

  const accessResult = canViewProblem(user, accessProblem);
  if (!accessResult.allowed) {
    const status = accessResult.status ?? 404;
    const body = accessResult.body ?? { success: false, error: 'Database problem not found.' };
    return NextResponse.json(body, { status });
  }

  try {
    const result = await gradeMongoQuery({ schemaDefinition: problem.schemaDefinition, studentQuery: parsed.data.query });
    return NextResponse.json({ success: !result.error, results: result.actualResult ?? [], error: result.error ?? null }, { status: result.error ? 400 : 200 });
  } catch (err) {
    return NextResponse.json({ success: false, results: [], error: err instanceof Error ? err.message : 'Preview execution failed.' }, { status: 502 });
  }
}