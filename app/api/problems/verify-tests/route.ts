import { NextResponse } from 'next/server';

import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { readJson } from '@/lib/http';
import { allowRunAttempt } from '@/lib/recoveryRateLimit';
import { executionBusyResponse, runnerErrorResponse } from '@/lib/executionSlots';
import { recordExpectedOutputs, verifyReferenceSolution, verifyTestsSchema } from '@/lib/referenceVerification';
import { workspaceFilesError } from '@/lib/workspace';
import { workspaceCases } from '@/lib/workspaceChallenge';

/**
 * POST: run a draft challenge's reference solution against all its test cases and
 * return per-case results. Nothing is stored; publishing re-runs this on the server.
 * The results are the author's own cases and outputs. Uses the Run rate limit.
 */
export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const payload = await readJson(req, 512 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = verifyTestsSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid tests or reference solution.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    if (!await allowRunAttempt(session.userId, req)) {
      return NextResponse.json({ success: false, error: 'Too many verification runs. Try again shortly.' }, { status: 429 });
    }
    const { referenceSolution, referenceLanguage, ...spec } = parsed.data;
    let result;
    if (spec.templateKind) {
      const cases = workspaceCases(spec.templateKind, spec.testCases);
      const filesError = workspaceFilesError(spec.dataFiles ?? []);
      if (typeof cases === 'string' || filesError) return NextResponse.json({ success: false, error: typeof cases === 'string' ? cases : filesError }, { status: 400 });
      result = await recordExpectedOutputs({ ...spec, testCases: cases }, referenceSolution, referenceLanguage);
    } else {
      result = await verifyReferenceSolution(spec, referenceSolution, referenceLanguage);
    }
    if (result.busy) return executionBusyResponse();
    if ('runnerError' in result) return runnerErrorResponse(result.runnerError);
    return NextResponse.json({ success: true, allPassed: result.allPassed, results: result.results });
  } catch (error) {
    console.error('Error verifying tests:', error);
    return NextResponse.json({ success: false, error: 'Verification failed. Try again.' }, { status: 500 });
  }
}
