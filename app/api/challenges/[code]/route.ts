import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import Problem from '@/models/problem';
import ProblemUnlock from '@/models/problemUnlock';
import TestSession from '@/models/testSession';
import { scheduleState } from '@/lib/challengeSchedule';
import { aiRoundActive } from '@/lib/aiRound';
import { allowChallengeLookup, challengeUnavailableResponse, enabledLanguagesFor } from '@/lib/challengeWorkspace';
import { canOpenShareCode, challengeViewerMode } from '@/lib/challengeAccessDecision';
import { Types } from 'mongoose';
import { studentEmailVerificationGate } from '@/lib/emailVerificationGate';
import { maxAttemptsFor } from '@/lib/submissionAttempts';
import { brandOf, companyBrands } from '@/lib/companyProfileStore';
import { findDbChallengeByCode } from '@/lib/challengeSharing';
import { ANSWER_KINDS, answerKindOf } from '@/lib/problemTemplates';
import { z } from 'zod';
import { loadStudentStageProblem, stagePublicFields } from '@/lib/stageStore';
import { StageUnavailableError } from '@/lib/stageGrading';
import { loadStudentVariantProblem, variantOpenFailure } from '@/lib/variantInstanceStore';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  let session;
  try { session = await requireAuth(); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  await connectToDatabase();
  if (session.role === 'student' && !await allowChallengeLookup(session.userId, request)) {
    return NextResponse.json({ success: false, error: 'Too many challenge lookups. Try again later.' }, { status: 429 });
  }
  const { code: raw } = await context.params;
  const code = raw.trim().toUpperCase();
  if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(code)) return challengeUnavailableResponse();
  // A code names a mentor challenge in either collection, or a hiring manager's
  // coding, answer-based or database challenge. Codes are unique across the two collections.
  const standard = await Problem.findOne({
    shareCode: code,
    status: 'open',
    $or: [{ problemFormat: 'coding' }, { postedByRole: 'mentor' }, { templateKind: { $in: ANSWER_KINDS } }],
  }).lean() as any;
  const database = standard ? null : await findDbChallengeByCode(code) as any;
  let problem = standard ?? database;
  const now = new Date();
  if (!problem) return challengeUnavailableResponse();
  const owner = Types.ObjectId.isValid(session.userId) &&
    String(problem.postedBy) === session.userId && problem.postedByRole === session.role;
  const viewerMode = challengeViewerMode({ student: session.role === 'student', owner });
  if (!viewerMode) return challengeUnavailableResponse();
  if (viewerMode === 'owner-preview' && !await allowChallengeLookup(session.userId, request)) {
    return NextResponse.json({ success: false, error: 'Too many challenge lookups. Try again later.' }, { status: 429 });
  }
  const audienceAllowed = !(problem.problemType === 'mentor_challenge' && problem.collegeId && problem.collegeId !== session.collegeId) &&
    !(problem.problemType === 'company' && Array.isArray(problem.collegeIds) && problem.collegeIds.length && !problem.collegeIds.includes(session.collegeId ?? ''));
  const revoked = Boolean(problem.shareRevokedAt);
  const expired = Boolean(problem.shareExpiresAt && problem.shareExpiresAt <= now);

  // Unverified students cannot access open (public practice) problems via share code
  if (viewerMode === 'student' && problem.visibility === 'open') {
    const gate = studentEmailVerificationGate(session.role, session.emailVerified, session.emailVerificationLegacy);
    if (!gate.allowed) {
      return NextResponse.json(gate.body, { status: gate.status });
    }
  }

  if (viewerMode === 'student') {
    if (!canOpenShareCode({ hasCode: Boolean(problem.shareCode), revoked, expired, audienceAllowed })) {
      return challengeUnavailableResponse();
    }
    try {
      // Bind the grant to the code just opened. After a regenerate, a student who
      // opens the new link moves their existing grant to it; the old code alone
      // no longer works (see canAccessProblem).
      await ProblemUnlock.updateOne({ userId: session.userId, problemId: problem._id },
        { $setOnInsert: { userId: session.userId, problemId: problem._id, unlockedAt: now }, $set: { shareCode: problem.shareCode } }, { upsert: true });
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
    }
  }
  const brand = brandOf(await companyBrands([problem.companyId]), problem.companyId);
  if (database) {
    // Database challenge: statement and schema only; the reference query and expected result never leave the server.
    const schedule = scheduleState(problem);
    const locked = viewerMode === 'student' && schedule === 'not_open';
    return NextResponse.json({ success: true, problem: {
      ...brand,
      _id: String(problem._id), title: problem.title, description: locked ? '' : problem.description, difficulty: problem.difficulty,
      problemFormat: problem.dbType, dbType: problem.dbType, schemaDefinition: locked ? '' : problem.schemaDefinition,
      locked, opensAt: problem.opensAt ?? null, closesAt: problem.closesAt ?? null, closed: schedule === 'closed', visibility: 'restricted',
    }, ...(viewerMode === 'owner-preview' ? { preview: { mode: 'owner', revoked, expired } } : {}) });
  }
  if (problem.problemFormat !== 'coding') {
    const schedule = scheduleState(problem);
    const answerKind = answerKindOf(problem);
    // The statement and questions are withheld until the challenge opens. The key is select:false and never loaded here.
    const notOpen = viewerMode === 'student' && schedule === 'not_open';
    const questions = notOpen ? [] : problem.quiz ?? [];
    return NextResponse.json({ success: true, problem: {
      ...(answerKind ? { ...brand, templateKind: answerKind, quiz: questions.map(({ prompt, options }: { prompt: string; options: string[] }) => ({ prompt, options })) } : {}),
      _id: String(problem._id), title: problem.title, description: answerKind && notOpen ? '' : problem.description,
      difficulty: problem.difficulty, problemFormat: 'open_ended',
      opensAt: problem.opensAt ?? null, closesAt: problem.closesAt ?? null,
      closed: schedule === 'closed', visibility: 'restricted',
    }, ...(viewerMode === 'owner-preview' ? { preview: { mode: 'owner', revoked, expired } } : {}) });
  }
  const enabledLanguages = enabledLanguagesFor(problem);
  const timeLimit = typeof problem.timeLimit === 'number' && problem.timeLimit > 0 ? problem.timeLimit : null;
  // A timed challenge's content (statement, samples, starter code) is withheld from
  // students until they start the clock, so nobody can read and solve it first.
  const schedule = scheduleState(problem);
  const locked = viewerMode === 'student' && (schedule === 'not_open' || (timeLimit !== null &&
    !(await TestSession.exists({ problemId: problem._id, studentId: session.userId }))));
  if (viewerMode === 'student' && !locked) {
    const index = z.coerce.number().int().min(0).max(9).safeParse(new URL(request.url).searchParams.get('stageIndex') ?? 0);
    if (!index.success) return NextResponse.json({ success: false, error: 'Invalid stage.' }, { status: 400 });
    try {
      problem = await loadStudentStageProblem(problem, session, index.data);
      problem = await loadStudentVariantProblem(problem, session.userId);
    } catch (error) {
      if (error instanceof StageUnavailableError) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
      // Building the variant runs the reference solution: a busy or failed runner is a 503, never a crash.
      const failure = variantOpenFailure(error);
      if (failure) return NextResponse.json(failure.body, { status: failure.status, headers: failure.retryAfter ? { 'Retry-After': failure.retryAfter } : undefined });
      throw error;
    }
  }
  const detail = {
    ...stagePublicFields(problem),
    ...brand,
    _id: String(problem._id), title: problem.title, description: locked ? '' : problem.description,
    locked, opensAt: problem.opensAt ?? null, closesAt: problem.closesAt ?? null, closed: schedule === 'closed',
    difficulty: problem.difficulty, problemFormat: 'coding', gradingMode: problem.gradingMode ?? 'stdin_stdout',
    templateKind: problem.templateKind ?? undefined,
    visibility: problem.visibility ?? 'restricted',
    sourceUrl: problem.sourceUrl ?? null,
    sourceLicence: problem.sourceLicence ?? null,
    hintsEnabled: Boolean(problem.hintsEnabled),
    maxAttempts: maxAttemptsFor(problem),
    aiAssistant: aiRoundActive(problem),
    timeLimit,
    functionName: problem.functionName, parameters: problem.parameters ?? [], returnType: problem.returnType,
    language: enabledLanguages[0] ?? problem.language ?? 'python', enabledLanguages,
    starterCode: locked ? {} : problem.starterCode ?? {},
    // Read-only files of a multi-file challenge (D-77): part of the task, not of the answer.
    dataFiles: locked ? [] : (problem.dataFiles ?? []).map(({ path, content }: { path: string; content: string }) => ({ path, content })),
    testCases: locked ? [] : (problem.testCases ?? []).filter((tc: any) => !tc.hidden).map(({ input, expectedOutput, hidden }: any) => viewerMode === 'owner-preview' ? { input, hidden } : ({ input, expectedOutput, hidden })),
    functionTestCases: locked ? [] : (problem.functionTestCases ?? []).filter((tc: any) => !tc.hidden).map(({ inputs, expectedOutput: _expectedOutput, hidden }: any) => viewerMode === 'owner-preview' ? { inputs, hidden } : ({ inputs, hidden })),
  };
  return NextResponse.json({ success: true, problem: detail, ...(viewerMode === 'owner-preview' ? {
    preview: { mode: 'owner', revoked, expired },
  } : {}) });
}
