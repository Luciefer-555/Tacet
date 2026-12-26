import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { loadStudentStageProblem, stagePublicFields } from '@/lib/stageStore';
import { StageUnavailableError } from '@/lib/stageGrading';

import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import { requireAuth, AuthError } from '@/lib/auth';
import { getStudentProblemScope } from '@/lib/studentProblemVisibility';
import { studentCanAccessProblem, enabledLanguagesFor } from '@/lib/challengeWorkspace';
import { studentEmailVerificationGate } from '@/lib/emailVerificationGate';
import { readJson } from '@/lib/http';
import { applyChallengeEdit, challengeEditSchema, findOwnedChallenge } from '@/lib/challengeEditing';
import { allowAuthoringAttempt } from '@/lib/recoveryRateLimit';
import { aiRoundActive } from '@/lib/aiRound';
import { aiAssistedAllowed, answerKindOf } from '@/lib/problemTemplates';
import { ownerQuestions } from '@/lib/answerChallenge';
import { editAnswerChallenge, findOwnedAnswerChallenge } from '@/lib/answerEditing';
import { validateProblemCreateInput } from '@/lib/problemValidation';
import { loadStudentVariantProblem, variantOpenFailure } from '@/lib/variantInstanceStore';
import { scheduleState } from '@/lib/challengeSchedule';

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
    if (!p || (session.role === 'student' && p.postedByRole === 'mentor' && p.visibility !== 'open' && !await studentCanAccessProblem(p, session.userId, session.collegeId, session.emailVerified))) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    // Unverified students cannot access open (public practice) problems
    if (session.role === 'student' && p.visibility === 'open') {
      const gate = studentEmailVerificationGate(session.role, session.emailVerified, session.emailVerificationLegacy);
      if (!gate.allowed) {
        return NextResponse.json(gate.body, { status: gate.status });
      }
    }

    // A seeded challenge is rewritten to this student's own variant: their
    // numbers in the statement and in every input. Other challenges and other
    // roles are handed back untouched.
    let forStudent = p;
    if (session.role === 'student') {
      try {
        const index = z.coerce.number().int().min(0).max(9).safeParse(new URL(_req.url).searchParams.get('stageIndex') ?? 0);
        if (!index.success) return NextResponse.json({ success: false, error: 'Invalid stage.' }, { status: 400 });
        const selected = await loadStudentStageProblem(p, session, index.data);
        forStudent = await loadStudentVariantProblem(selected, session.userId);
      } catch (error) {
        if (error instanceof StageUnavailableError) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
        // A first open builds the variant, which executes the reference
        // solution. With no shared slot free the student is asked to retry
        // rather than being shown a statement with placeholders in it.
        // The same holds when the runner itself fails (down, rate-limited): a 503, never a crash.
        const failure = variantOpenFailure(error);
        if (failure) {
          return NextResponse.json(failure.body, { status: failure.status, headers: failure.retryAfter ? { 'Retry-After': failure.retryAfter } : undefined });
        }
        throw error;
      }
    }

    // Nothing of a challenge is read before it opens, as on its share link.
    const notOpen = session.role === 'student' && scheduleState(p) === 'not_open';

    // Students only see non-hidden test cases
    const testCases = session.role === 'student'
      ? notOpen ? [] : (forStudent.testCases ?? []).filter((tc: any) => !tc.hidden)
      : p.testCases ?? [];

    return NextResponse.json({
      success: true,
      problem: {
        ...stagePublicFields(forStudent),
        _id: p._id,
        title: p.title,
        description: notOpen ? '' : forStudent.description,
        difficulty: p.difficulty,
        status: p.status,
        visibility: p.visibility ?? 'restricted',
        sourceUrl: p.sourceUrl ?? null,
        sourceLicence: p.sourceLicence ?? null,
        sourceCompany: p.sourceCompany ?? null,
        hintsEnabled: Boolean(p.hintsEnabled),
        problemFormat: p.problemFormat ?? 'open_ended',
        templateKind: p.templateKind ?? null,
        language: p.language ?? null,
        enabledLanguages: p.problemFormat === 'coding' ? enabledLanguagesFor(p) : undefined,
        starterCode: p.problemFormat === 'coding' ? (notOpen ? {} : forStudent.starterCode ?? {}) : undefined,
        dataFiles: p.problemFormat === 'coding' ? (notOpen ? [] : p.dataFiles ?? []).map(({ path, content }: { path: string; content: string }) => ({ path, content })) : undefined,
        gradingMode: p.gradingMode,
        aiAssistant: aiRoundActive(p),
        functionName: p.functionName,
        parameters: p.parameters,
        returnType: p.returnType,
        testCases,
        requiredSkills: p.requiredSkills ?? [],
        // Owner-only edit fields (the scope above already limits non-students to owners).
        ...(session.role !== 'student' ? {
          timeLimit: p.timeLimit ?? null,
          maxAttempts: p.maxAttempts ?? 3,
          opensAt: p.opensAt ?? null,
          closesAt: p.closesAt ?? null,
          functionTestCases: p.functionTestCases ?? [],
          aiAssistantPermitted: aiAssistedAllowed(p),
          ...(answerKindOf(p) === 'multiple_choice' ? { questions: await ownerQuestions(p._id) } : {}),
          ...(answerKindOf(p) === 'written' ? { rubric: p.rubric ?? '' } : {}),
        } : {}),
      },
    });
  } catch (error) {
    console.error('Error fetching problem:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch problem.' }, { status: 500 });
  }
}

/**
 * PATCH: the owner edits a published coding challenge (statement, tests, time limit,
 * attempts). Owner-scoped by lib/scope ownedProblemFilter; others get a 404. When test
 * cases change, the response says how many submissions need re-grading.
 */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;
  if (!Types.ObjectId.isValid(id)) {
    return NextResponse.json({ success: false, error: 'Invalid problem ID format.' }, { status: 400 });
  }
  const payload = await readJson(req, 512 * 1024);
  if (payload instanceof Response) return payload;
  // Same guard as create: clients can never make a problem open or set open-problem fields.
  const guard = validateProblemCreateInput({ ...(payload && typeof payload === 'object' ? payload : {}), role: session.role } as any);
  if (!guard.valid) {
    return NextResponse.json({ success: false, error: guard.error }, { status: 400 });
  }
  try {
    await connectToDatabase();
    // A challenge students answer (D-77) has its own fields and runs nothing.
    const answered = await findOwnedAnswerChallenge(session, id);
    if (answered) {
      const outcome = await editAnswerChallenge(answered, payload, session);
      return NextResponse.json(outcome.body, { status: outcome.status });
    }
    const parsed = challengeEditSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid edit.' }, { status: 400 });
    }
    const problem = await findOwnedChallenge(session, id);
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    // Any edit that changes what students solve runs the reference solution.
    const { description, testCases, functionTestCases, seededVariants, stages } = parsed.data;
    const executes = Boolean(testCases || functionTestCases || seededVariants?.enabled || stages || (description !== undefined && problem.seededVariants?.enabled));
    if (executes && !await allowAuthoringAttempt(session.userId, req)) {
      return NextResponse.json({ success: false, error: 'Too many verification runs. Try again shortly.' }, { status: 429 });
    }
    const result = await applyChallengeEdit(problem, parsed.data);
    if (result.refused) {
      return NextResponse.json(result.body, { status: result.status });
    }
    return NextResponse.json({
      success: true,
      testsChanged: result.testsChanged,
      staleSubmissions: result.staleSubmissions,
      variantsDropped: result.variantsDropped,
      problem: { _id: String(result.problem._id), title: result.problem.title, testsVersion: result.problem.testsVersion ?? 0 },
    });
  } catch (error) {
    console.error('Error editing challenge:', error);
    return NextResponse.json({ success: false, error: 'Failed to save the challenge.' }, { status: 500 });
  }
}
