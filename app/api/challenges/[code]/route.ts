import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import Problem from '@/models/problem';
import ProblemUnlock from '@/models/problemUnlock';
import { allowChallengeLookup, challengeUnavailableResponse, enabledLanguagesFor } from '@/lib/challengeWorkspace';
import { canOpenShareCode } from '@/lib/challengeAccessDecision';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  let session;
  try { session = await requireAuth(['student']); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  await connectToDatabase();
  if (!await allowChallengeLookup(session.userId, request)) {
    return NextResponse.json({ success: false, error: 'Too many challenge lookups. Try again later.' }, { status: 429 });
  }
  const { code: raw } = await context.params;
  const code = raw.trim().toUpperCase();
  if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(code)) return challengeUnavailableResponse();
  const problem = await Problem.findOne({ shareCode: code, problemFormat: 'coding', status: 'open' }).lean() as any;
  const now = new Date();
  if (!problem) return challengeUnavailableResponse();
  const audienceAllowed = !((problem.problemType === 'class_assignment' || problem.postedByRole === 'mentor') && problem.collegeId && problem.collegeId !== session.collegeId) &&
    !(problem.problemType === 'company' && Array.isArray(problem.collegeIds) && problem.collegeIds.length && !problem.collegeIds.includes(session.collegeId ?? ''));
  if (!canOpenShareCode({ hasCode: Boolean(problem.shareCode), revoked: Boolean(problem.shareRevokedAt), expired: Boolean(problem.shareExpiresAt && problem.shareExpiresAt <= now), audienceAllowed })) {
    return challengeUnavailableResponse();
  }
  try {
    await ProblemUnlock.updateOne({ userId: session.userId, problemId: problem._id },
      { $setOnInsert: { userId: session.userId, problemId: problem._id, unlockedAt: now, shareCode: problem.shareCode } }, { upsert: true });
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }
  const enabledLanguages = enabledLanguagesFor(problem);
  return NextResponse.json({ success: true, problem: {
    _id: String(problem._id), title: problem.title, description: problem.description,
    difficulty: problem.difficulty, problemFormat: 'coding', gradingMode: problem.gradingMode ?? 'stdin_stdout',
    functionName: problem.functionName, parameters: problem.parameters ?? [], returnType: problem.returnType,
    language: enabledLanguages[0] ?? problem.language ?? 'python', enabledLanguages,
    starterCode: problem.starterCode ?? {},
    testCases: (problem.testCases ?? []).filter((tc: any) => !tc.hidden).map(({ input, expectedOutput, hidden }: any) => ({ input, expectedOutput, hidden })),
    functionTestCases: (problem.functionTestCases ?? []).filter((tc: any) => !tc.hidden).map(({ inputs, hidden }: any) => ({ inputs, hidden })),
  } });
}
