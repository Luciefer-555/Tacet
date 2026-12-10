import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import TestSession from '@/models/testSession';
import Problem from '@/models/problem';
import { autoPromoteTestSession } from '@/lib/submissionGrading';
import { Types } from 'mongoose';

export const runtime = 'nodejs';

/**
 * `problemId` is required: without it this route would sweep every active test
 * session a caller can see. `studentId` is only honoured for a mentor or admin
 * (a student is always scoped to themselves below), and both ids have to be real
 * ObjectIds, since an arbitrary string reaching a Mongoose filter throws a
 * CastError and turns a bad request into a 500.
 */
const autoPromoteSchema = z.object({
  // The message names the field for both the missing and the malformed case: the
  // caller cannot tell from a bare "Required" which filter it left out.
  problemId: z
    .string({ message: 'A valid problemId filter is required.' })
    .refine((value) => Types.ObjectId.isValid(value), 'A valid problemId filter is required.'),
  studentId: z
    .string({ message: 'studentId must be a valid id.' })
    .refine((value) => Types.ObjectId.isValid(value), 'studentId must be a valid id.')
    .optional(),
});

export async function POST(request: Request) {
  let session;
  try {
    session = await requireAuth(['student', 'mentor', 'admin']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  try {
    await connectToDatabase();
    const payload = await readJson(request);
    if (payload instanceof Response) return payload;
    const parsed = autoPromoteSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message ?? 'A valid problemId filter is required.' },
        { status: 400 },
      );
    }
    const body = parsed.data;

    const query: Record<string, any> = { status: 'active' };

    // A student may only ever promote their own sessions, whatever the body says.
    if (session.role === 'student') {
      query.studentId = session.userId;
    } else if (body.studentId) {
      query.studentId = new Types.ObjectId(body.studentId);
    }

    query.problemId = new Types.ObjectId(body.problemId);

    if (session.role === 'mentor') {
      const mentorId = new Types.ObjectId(session.userId);
      const ownedProblem = await Problem.exists({
        _id: body.problemId,
        postedBy: mentorId,
        postedByRole: 'mentor',
        collegeId: session.collegeId,
      });
      if (!ownedProblem) {
        return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
      }
    }

    const sessions = await TestSession.find(query);
    const outcomes = [];

    for (const s of sessions) {
      const result = await autoPromoteTestSession(s);
      outcomes.push({ sessionId: (s as any)._id.toString(), ...result });
    }

    return NextResponse.json({
      success: true,
      evaluatedCount: sessions.length,
      promotedCount: outcomes.filter((o) => o.promoted).length,
      outcomes,
    });
  } catch (err: any) {
    console.error('Failed to run auto-promotion:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error.' }, { status: 500 });
  }
}
