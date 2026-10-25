import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import TestSession from '@/models/testSession';
import Class from '@/models/class';
import Problem from '@/models/problem';
import { autoPromoteTestSession } from '@/lib/submissionGrading';
import { Types } from 'mongoose';

export const runtime = 'nodejs';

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
    let body: any = {};
    try {
      body = await readJson(request); if (body instanceof Response) return body;
    } catch {
      // empty body allowed
    }

    const query: Record<string, any> = { status: 'active' };

    // If student, scope to themselves
    if (session.role === 'student') {
      query.studentId = session.userId;
    } else if (body.studentId) {
      query.studentId = body.studentId;
    }

    if (body.problemId) {
      query.problemId = body.problemId;
    }
    if (body.classId) {
      query.classId = body.classId;
    }

    if (session.role === 'mentor') {
      if (!body.classId && !body.problemId) {
        return NextResponse.json({ success: false, error: 'A classId or problemId filter is required.' }, { status: 400 });
      }

      const mentorId = new Types.ObjectId(session.userId);
      if (body.classId) {
        if (!Types.ObjectId.isValid(body.classId)) {
          return NextResponse.json({ success: false, error: 'Class not found.' }, { status: 404 });
        }
        const ownedClass = await Class.exists({
          _id: body.classId,
          mentorId,
          collegeId: session.collegeId,
        });
        if (!ownedClass) {
          return NextResponse.json({ success: false, error: 'Class not found.' }, { status: 404 });
        }
      }
      if (body.problemId) {
        if (!Types.ObjectId.isValid(body.problemId)) {
          return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
        }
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
