import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { Types } from 'mongoose';
import { z } from 'zod';
import { CHALLENGE_LANGUAGES } from '@/lib/challengeLanguages';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import TestSession from '@/models/testSession';
import { scheduleRefusal } from '@/lib/challengeSchedule';
import { requireAuth, AuthError } from '@/lib/auth';
import { executeSnippet, judge0MaxConcurrency } from '@/lib/codeExecutor';
import { mapWithConcurrency } from '@/lib/concurrency';
import { verdictFor } from '@/lib/judgeVerdict';
import { buildJavaHarness } from '@/lib/function-grading/java-harness-template';
import { compareFunctionOutput } from '@/lib/function-grading/compare-output';
import { enabledLanguagesFor, studentCanAccessProblem } from '@/lib/challengeWorkspace';
import { ExecutionBusyError, loadStudentVariantProblem, type StudentVariantProblem } from '@/lib/variantInstanceStore';
import { allowRunAttempt } from '@/lib/recoveryRateLimit';
import { acquireJudge0Slot, executionBusyResponse } from '@/lib/executionSlots';
import { studentEmailVerificationGate } from '@/lib/emailVerificationGate';
import { loadStudentStageProblem } from '@/lib/stageStore';
import { StageUnavailableError } from '@/lib/stageGrading';

export const runtime = 'nodejs';

const runSchema = z.object({
  stageIndex: z.number().int().min(0).max(9).default(0),
  problemId: z.string().min(1, 'problemId is required'),
  code: z.string().min(1, 'Code cannot be empty').max(64 * 1024, 'Code exceeds the 64 KB limit.'),
  language: z.enum(CHALLENGE_LANGUAGES).optional(),
  customInput: z.string().max(32 * 1024, 'Custom input exceeds the 32 KB limit.').optional(),
});

const MAX_RUN_BODY_BYTES = 128 * 1024;

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  let payload: any;
  try {
    payload = await readJson(req, MAX_RUN_BODY_BYTES); if (payload instanceof Response) return payload;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parseResult = runSchema.safeParse(payload);
  if (!parseResult.success) {
    return NextResponse.json(
      { success: false, error: parseResult.error.issues[0]?.message ?? 'Invalid run payload.' },
      { status: 400 }
    );
  }

  if (!await allowRunAttempt(session.userId, req)) {
    return NextResponse.json({ success: false, error: 'Too many code executions. Try again shortly.' }, { status: 429 });
  }

  const { problemId, code, language: requestedLanguage, customInput } = parseResult.data;

  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }

  await connectToDatabase();

  const problem = await Problem.findById(problemId).lean();
  // Run executes code, so it exists only for coding problems. Other formats get the
  // same generic 404 as an unknown id, so Run cannot be used to probe problem ids.
  if (!problem || (problem as any).problemFormat !== 'coding') {
    return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
  }

  // Unverified students cannot run code on open (public practice) problems
  if ((problem as any).visibility === 'open') {
    const gate = studentEmailVerificationGate(session.role, session.emailVerified, session.emailVerificationLegacy);
    if (!gate.allowed) {
      return NextResponse.json(gate.body, { status: gate.status });
    }
  }

  if (!await studentCanAccessProblem(problem, session.userId, session.collegeId, session.emailVerified)) {
    return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
  }

  // Only between opensAt and closesAt.
  let selected: StudentVariantProblem;
  try { selected = await loadStudentStageProblem(problem, session, parseResult.data.stageIndex); }
  catch (error) {
    if (error instanceof StageUnavailableError) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    throw error;
  }
  const outsideWindow = scheduleRefusal(problem as any, 'run');
  if (outsideWindow) return NextResponse.json(outsideWindow.body, { status: outsideWindow.status });

  // Timed tests: Run only while the student's clock is running.
  if ((problem as any).timeLimit &&
      !await TestSession.exists({ problemId: (problem as any)._id, studentId: session.userId, status: 'active' })) {
    return NextResponse.json(
      { success: false, code: 'TIMED_TEST_NOT_STARTED', error: 'Start the timed test before running code.' },
      { status: 403 }
    );
  }

  // Mentor challenges stay within their creating college after the share unlock.
  if ((problem as any).problemType === 'mentor_challenge' || (problem as any).postedByRole === 'mentor') {
    if ((problem as any).collegeId && session.collegeId !== (problem as any).collegeId.toString()) {
      return NextResponse.json(
        { success: false, error: 'This challenge is restricted to students of the hosting college.' },
        { status: 403 }
      );
    }
  }

  // On a seeded challenge, Run executes against this student's own numbers.
  // Their variant is built here if this is their first open, so Run and Submit
  // can never disagree about what the inputs are.
  let forStudent: StudentVariantProblem;
  try {
    forStudent = await loadStudentVariantProblem(selected as StudentVariantProblem, session.userId);
  } catch (error) {
    // Building a variant executes the reference solution, so it takes a shared
    // slot and answers the same 503 as Run itself when none is free.
    if (error instanceof StageUnavailableError) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    if (error instanceof ExecutionBusyError) return executionBusyResponse();
    throw error;
  }

  const isFunctionSignature = (problem as any).gradingMode === 'function_signature';
  const language = requestedLanguage || (problem as any).language || enabledLanguagesFor(problem)[0] || 'python';
  if ((problem as any).problemFormat === 'coding' && !enabledLanguagesFor(problem).includes(language)) {
    return NextResponse.json({ success: false, code: 'LANGUAGE_NOT_ENABLED', error: 'This language is not enabled for the challenge.' }, { status: 400 });
  }

  // One shared Judge0 slot per request caps concurrent sandbox load.
  const releaseSlot = await acquireJudge0Slot();
  if (!releaseSlot) return executionBusyResponse();
  try {
    if (isFunctionSignature) {
      const visibleCases = ((problem as any).functionTestCases || []).filter((tc: any) => !tc.hidden);
      const results: Array<{
        inputs: Record<string, any>;
        expectedOutput: any;
        actualOutput: string;
        stderr: string;
        passed: boolean;
        verdict: string;
        time: number | null;
        memory: number | null;
      }> = [];

      let harnesses: string[];
      try {
        harnesses = visibleCases.map((tc: any) => buildJavaHarness({
          functionName: (problem as any).functionName,
          parameters: (problem as any).parameters || [],
          returnType: (problem as any).returnType,
          studentCode: code,
          testCaseInputsJson: JSON.stringify(tc.inputs),
        }));
      } catch (err: any) {
        return NextResponse.json(
          { success: false, error: `Harness generation failed: ${err.message}` },
          { status: 400 }
        );
      }

      results.push(...await mapWithConcurrency(visibleCases, judge0MaxConcurrency(process.env), async (tc: any, index) => {
        const harnessCode = harnesses[index];
        try {
          const execRes = await executeSnippet('java', harnessCode, '');
          const verdict = verdictFor(execRes.statusId, compareFunctionOutput((problem as any).returnType, execRes.output, tc.expectedOutput));
          return {
            inputs: tc.inputs,
            expectedOutput: tc.expectedOutput,
            actualOutput: execRes.output,
            stderr: execRes.stderr,
            passed: verdict === 'passed',
            verdict,
            time: execRes.time,
            memory: execRes.memory,
          };
        } catch (err: any) {
          return {
            inputs: tc.inputs,
            expectedOutput: tc.expectedOutput,
            actualOutput: `Execution error: ${err.message}`,
            stderr: '',
            passed: false,
            verdict: 'execution_error' as const,
            time: null,
            memory: null,
          };
        }
      }));

      // Do NOT write anything to MongoDB! Computed live only.
      const passedCases = results.filter((r) => r.passed).length;
      return NextResponse.json({
        success: true,
        testResults: results,
        results,
        passedCases,
        totalCases: results.length,
      });
    } else {
      // Standard stdin/stdout coding problem
      const visibleCases = customInput !== undefined
        ? [{ input: customInput, expectedOutput: '' }]
        : (forStudent.testCases || []).filter((tc: any) => !tc.hidden);
      const results: Array<{
        input: string;
        expectedOutput: string;
        actualOutput: string;
        stderr: string;
        passed: boolean;
        verdict: string;
        time: number | null;
        memory: number | null;
      }> = [];

      results.push(...await mapWithConcurrency(visibleCases, judge0MaxConcurrency(process.env), async (tc: any) => {
        try {
          const execRes = await executeSnippet(language, code, tc.input ?? '');
          // Custom input has no expected output, so only the execution verdict matters.
          const verdict = verdictFor(execRes.statusId, customInput !== undefined || execRes.output === (tc.expectedOutput ?? '').trimEnd());
          return {
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            actualOutput: execRes.output,
            stderr: execRes.stderr,
            passed: customInput === undefined && verdict === 'passed',
            verdict,
            time: execRes.time,
            memory: execRes.memory,
          };
        } catch (err: any) {
          return {
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            actualOutput: `Execution error: ${err.message}`,
            stderr: '',
            passed: false,
            verdict: 'execution_error' as const,
            time: null,
            memory: null,
          };
        }
      }));

      // Do NOT write anything to MongoDB!
      const passedCases = results.filter((r) => r.passed).length;
      return NextResponse.json({
        success: true,
        testResults: results,
        results,
        passedCases,
        totalCases: results.length,
      });
    }
  } finally {
    await releaseSlot();
  }
}
