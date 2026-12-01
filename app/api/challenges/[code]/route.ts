import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import Problem from '@/models/problem';
import ProblemUnlock from '@/models/problemUnlock';
import TestSession from '@/models/testSession';
import { scheduleState } from '@/lib/challengeSchedule';
import { allowChallengeLookup, challengeUnavailableResponse, enabledLanguagesFor } from '@/lib/challengeWorkspace';
import { canOpenShareCode, challengeViewerMode } from '@/lib/challengeAccessDecision';
import { Types } from 'mongoose';
import { studentEmailVerificationGate } from '@/lib/emailVerificationGate';
import { maxAttemptsFor } from '@/lib/submissionAttempts';
import { findDbChallengeByCode } from '@/lib/challengeSharing';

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
  // A code names a mentor challenge in either collection, or a hiring-manager
  // coding challenge. Codes are unique across the two problem collections.
  const standard = await Problem.findOne({
    shareCode: code,
    status: 'open',
    $or: [{ problemFormat: 'coding' }, { postedByRole: 'mentor' }],
  }).lean() as any;
  const database = standard ? null : await findDbChallengeByCode(code) as any;
  const problem = standard ?? database;
  const now = new Date();
  if (!problem) return challengeUnavailableResponse();
  const owner = Types.ObjectId.isValid(session.userId) &&
    String(problem.postedBy) === session.userId && problem.postedByRole === session.role;
  const viewerMode = challengeViewerMode({ student: session.role === 'student', owner });
  if (!viewerMode) return challengeUnavailableResponse();
  if (viewerMode === 'owner-preview' && !await allowChallengeLookup(session.userId, request)) {
    return NextResponse.json({ success: false, error: 'Too many challenge lookups. Try again later.' }, { status: 429 });
  }
  const audienceAllowed = !((problem.problemType === 'class_assignment' || problem.postedByRole === 'mentor') && problem.collegeId && problem.collegeId !== session.collegeId) &&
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
  if (database) {
    // Database challenge: statement and schema only; the reference query and expected result never leave the server.
    const schedule = scheduleState(problem);
    const locked = viewerMode === 'student' && schedule === 'not_open';
    return NextResponse.json({ success: true, problem: {
      _id: String(problem._id), title: problem.title, description: locked ? '' : problem.description, difficulty: problem.difficulty,
      problemFormat: problem.dbType, dbType: problem.dbType, schemaDefinition: locked ? '' : problem.schemaDefinition,
      locked, opensAt: problem.opensAt ?? null, closesAt: problem.closesAt ?? null, closed: schedule === 'closed', visibility: 'restricted',
    }, ...(viewerMode === 'owner-preview' ? { preview: { mode: 'owner', revoked, expired } } : {}) });
  }
  if (problem.problemFormat !== 'coding') {
    const schedule = scheduleState(problem);
    return NextResponse.json({ success: true, problem: {
      _id: String(problem._id), title: problem.title, description: problem.description,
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
  const detail = {
    _id: String(problem._id), title: problem.title, description: locked ? '' : problem.description,
    locked, opensAt: problem.opensAt ?? null, closesAt: problem.closesAt ?? null, closed: schedule === 'closed',
    difficulty: problem.difficulty, problemFormat: 'coding', gradingMode: problem.gradingMode ?? 'stdin_stdout',
    visibility: problem.visibility ?? 'restricted',
    sourceUrl: problem.sourceUrl ?? null,
    sourceLicence: problem.sourceLicence ?? null,
    hintsEnabled: Boolean(problem.hintsEnabled),
    maxAttempts: maxAttemptsFor(problem),
    timeLimit,
    functionName: problem.functionName, parameters: problem.parameters ?? [], returnType: problem.returnType,
    language: enabledLanguages[0] ?? problem.language ?? 'python', enabledLanguages,
    starterCode: locked ? {} : problem.starterCode ?? {},
    testCases: locked ? [] : (problem.testCases ?? []).filter((tc: any) => !tc.hidden).map(({ input, expectedOutput, hidden }: any) => viewerMode === 'owner-preview' ? { input, hidden } : ({ input, expectedOutput, hidden })),
    functionTestCases: locked ? [] : (problem.functionTestCases ?? []).filter((tc: any) => !tc.hidden).map(({ inputs, expectedOutput, hidden }: any) => viewerMode === 'owner-preview' ? { inputs, hidden } : ({ inputs, hidden })),
  };
  return NextResponse.json({ success: true, problem: detail, ...(viewerMode === 'owner-preview' ? {
    preview: { mode: 'owner', revoked, expired },
  } : {}) });
}
