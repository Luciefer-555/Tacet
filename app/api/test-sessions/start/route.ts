import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { scheduleRefusal, sessionDeadlineMs } from '@/lib/challengeSchedule';
import { INVALID_PROBLEM_ID, startSessionSchema } from '@/lib/testSessionInput';
import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import TestSession from '@/models/testSession';
import ClassMembership from '@/models/classMembership';
import { autoPromoteTestSession, AUTO_PROMOTION_MESSAGE } from '@/lib/submissionGrading';
import { studentCanAccessProblem, enabledLanguagesFor } from '@/lib/challengeWorkspace';

export const runtime = 'nodejs';

// POST — Start a timed test session (records server-side startedAt)
export async function POST(request: Request) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  try {
    const body = await readJson(request); if (body instanceof Response) return body;
    const parsed = startSessionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: INVALID_PROBLEM_ID }, { status: 400 });
    }
    const { problemId } = parsed.data;

    await connectToDatabase();

    const problem = await Problem.findById(problemId).lean() as any;
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    if (problem.problemFormat === 'coding' && !await studentCanAccessProblem(problem, session.userId, session.collegeId, session.emailVerified)) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    if (!problem.timeLimit) {
      return NextResponse.json({ success: false, error: 'This problem is not a timed test.' }, { status: 400 });
    }

    if (problem.problemFormat === 'coding' && !enabledLanguagesFor(problem).length) {
      return NextResponse.json({ success: false, code: 'LANGUAGE_NOT_ENABLED' }, { status: 400 });
    }

    // A timed test starts only between opensAt and closesAt.
    const outsideWindow = scheduleRefusal(problem, 'run');
    if (outsideWindow && !(await TestSession.exists({ problemId, studentId: session.userId }))) {
      return NextResponse.json(outsideWindow.body, { status: outsideWindow.status });
    }

    // Coding problems were already checked by studentCanAccessProblem, which accepts
    // either approved class membership or a valid share-code unlock. Other class-scoped
    // formats still require approved membership.
    if (problem.classId && problem.problemFormat !== 'coding') {
      const membership = await ClassMembership.findOne({
        classId: problem.classId,
        studentId: session.userId,
        status: 'approved',
      });
      if (!membership) {
        return NextResponse.json(
          { success: false, error: 'You must be an approved member of the class to start this test.' },
          { status: 403 }
        );
      }
    }

    // Check for existing session — if already started, return existing (idempotent)
    const existing = await TestSession.findOne({
      problemId,
      studentId: session.userId,
    });

    if (existing) {
      const deadlineMs = sessionDeadlineMs(existing.startedAt, existing.timeLimitMinutes, problem.closesAt);
      const now = Date.now();

      // Check if already submitted or auto-promoted
      if (existing.status === 'submitted') {
        return NextResponse.json({
          success: true,
          status: 'submitted',
          autoPromoted: Boolean(existing.autoPromoted),
          message: existing.autoPromoted
            ? AUTO_PROMOTION_MESSAGE
            : 'You have already submitted this test.',
          submissionId: existing.submissionId ? existing.submissionId.toString() : null,
        });
      }

      // Check if past deadline + 5 minutes for dropped-connection auto-promotion
      if (existing.status === 'active' && now > deadlineMs + 5 * 60 * 1000) {
        const promo = await autoPromoteTestSession(existing);
        if (promo.promoted) {
          return NextResponse.json({
            success: true,
            status: 'submitted',
            autoPromoted: true,
            message: AUTO_PROMOTION_MESSAGE,
            submissionId: promo.submission?._id.toString(),
          });
        }
      }

      if (now > deadlineMs + 60_000) {
        // Past deadline + grace: mark expired
        existing.status = 'expired';
        await existing.save();
        return NextResponse.json(
          { success: false, error: 'Your test session has expired.' },
          { status: 410 }
        );
      }
      return NextResponse.json({
        success: true,
        testSession: {
          id: (existing as any)._id.toString(),
          startedAt: existing.startedAt,
          timeLimitMinutes: existing.timeLimitMinutes,
          deadlineMs,
          remainingMs: Math.max(0, deadlineMs - now),
          draftCode: existing.draftCode || '',
          status: existing.status,
        },
      });
    }

    // Create new test session — server stamps the start time
    const testSession = await TestSession.create({
      problemId,
      studentId: session.userId,
      classId: problem.classId || null,
      startedAt: new Date(),
      timeLimitMinutes: problem.timeLimit,
      status: 'active',
    });

    const deadlineMs = sessionDeadlineMs(testSession.startedAt, testSession.timeLimitMinutes, problem.closesAt);

    return NextResponse.json(
      {
        success: true,
        testSession: {
          id: (testSession as any)._id.toString(),
          startedAt: testSession.startedAt,
          timeLimitMinutes: testSession.timeLimitMinutes,
          deadlineMs,
          remainingMs: Math.max(0, deadlineMs - Date.now()),
          draftCode: '',
          status: 'active',
        },
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error('Failed to start test session:', err);
    return NextResponse.json({ success: false, error: 'Internal server error.' }, { status: 500 });
  }
}
