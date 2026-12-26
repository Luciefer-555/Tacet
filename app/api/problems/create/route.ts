import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import Company from '@/models/company';
import { syncProblemNode } from '@/lib/graphSync';
import { requireAuth, AuthError } from '@/lib/auth';
import { validateCollegeIds } from '@/lib/collegeTargeting';
import { validateProblemCreateInput } from '@/lib/problemValidation';
import { z } from 'zod';
import { DEFAULT_MAX_ATTEMPTS, MAX_ATTEMPTS_CEILING } from '@/lib/submissionAttempts';
import { answeredTestCasesSchema, functionTestCasesSchema, NO_EXPECTED_OUTPUT_ERROR, problemFieldsError, TEST_CASES_ERROR } from '@/lib/problemSchemas';
import { recordExpectedOutputs, referenceFieldsSchema, REFERENCE_FAILED, REFERENCE_REQUIRED, verifyReferenceSolution } from '@/lib/referenceVerification';
import { isWorkspaceKind, type WorkspaceFile } from '@/lib/workspace';
import { workspaceDraft, type WorkspaceCase } from '@/lib/workspaceChallenge';
import { executionBusyResponse, runnerErrorResponse } from '@/lib/executionSlots';
import { allowAuthoringAttempt } from '@/lib/recoveryRateLimit';
import { CHALLENGE_LANGUAGES, LANGUAGE_ERROR } from '@/lib/challengeLanguages';
import { SCHEDULE_ORDER_ERROR, scheduleFieldsSchema, scheduleOutOfOrder } from '@/lib/challengeSchedule';
import { verifyStageDefinitions } from '@/lib/stageAuthoring';
import { pilotCreationRefusal } from '@/lib/pilotMode';
import { answerKindOf, PROBLEM_TEMPLATES, resolveCreateTemplate, startingCodeProblem, STARTING_CODE_PASSES } from '@/lib/problemTemplates';
import { answerChallengeFields, type AnswerFields } from '@/lib/answerChallenge';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  try {
    if (!session.emailVerified) {
      return NextResponse.json(
        { success: false, error: 'Please verify your email before posting problems. Check your inbox or request a new verification link.' },
        { status: 403 }
      );
    }

    await connectToDatabase();

    const body = await readJson(req); if (body instanceof Response) return body;

    const pilotRefusal = pilotCreationRefusal(session.role, body?.problemFormat, process.env, body?.templateKind);
    if (pilotRefusal) return NextResponse.json(pilotRefusal.body, { status: pilotRefusal.status });

    // Validate problem creation input: reject visibility:open and open-problem-only fields from clients
    const validation = validateProblemCreateInput({ ...body, role: session.role });
    if (!validation.valid) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }
    const fieldsError = problemFieldsError(body);
    if (fieldsError) return NextResponse.json({ success: false, error: fieldsError }, { status: 400 });

  if (session.role === 'hiring_manager') {
    const companyExists = await Company.exists({ companyId: session.companyId });
    if (!companyExists) {
      return NextResponse.json(
        { success: false, error: 'Please complete company onboarding before posting problems.' },
        { status: 403 }
      );
    }
    if (body.companyId && body.companyId !== session.companyId) {
      return NextResponse.json(
        { success: false, error: 'Cannot create a problem for a different company than your own.' },
        { status: 403 }
      );
    }
    const collegeTargeting = await validateCollegeIds(body.collegeIds);
    if (!collegeTargeting.valid) {
      return NextResponse.json({ success: false, error: collegeTargeting.error }, { status: 400 });
    }
    body.collegeIds = collegeTargeting.ids;
  } else if (session.role === 'mentor') {
    if (body.collegeId && body.collegeId !== session.collegeId) {
      return NextResponse.json(
        { success: false, error: 'Cannot create a challenge for a different college than your own.' },
        { status: 403 }
      );
    }
  }

  // Coding-problem validation
  const problemFormat = body.problemFormat ?? 'open_ended';
  // A challenge students answer (not run) is stored as open-ended, under its own template.
  const answerKind = problemFormat === 'open_ended' ? answerKindOf({ templateKind: body.templateKind }) : null;
  const chosen = resolveCreateTemplate(body, problemFormat === 'coding' ? 'coding' : answerKind ? PROBLEM_TEMPLATES[answerKind].family : 'open_ended');
  if (!chosen.ok) return NextResponse.json(chosen.body, { status: 400 });
  let answerFields: AnswerFields = {};
  if (answerKind) {
    const answered = answerChallengeFields(answerKind, body);
    if (!answered.ok) return NextResponse.json({ success: false, error: answered.error }, { status: 400 });
    answerFields = answered.fields;
  }
  // Optional schedule: Run/Submit only between opensAt and closesAt.
  const scheduleResult = scheduleFieldsSchema.safeParse({ opensAt: body.opensAt ?? undefined, closesAt: body.closesAt ?? undefined });
  if (!scheduleResult.success || scheduleOutOfOrder(scheduleResult.data?.opensAt, scheduleResult.data?.closesAt)) {
    return NextResponse.json({ success: false, error: scheduleResult.success ? SCHEDULE_ORDER_ERROR : 'opensAt and closesAt must be ISO date-times.' }, { status: 400 });
  }

  // Timed-test length in minutes. Validated here because it reaches the Problem
  // document as a Number: a non-numeric value used to become NaN and fail the
  // write with a 500 instead of telling the author what was wrong. The ceiling is
  // a day, which is far longer than any pilot test and still finite.
  const timeLimitResult = z
    .number()
    .int('timeLimit must be a whole number of minutes.')
    .min(1, 'timeLimit must be at least 1 minute.')
    .max(1440, 'timeLimit cannot exceed 1440 minutes.')
    .optional()
    .safeParse(body.timeLimit ?? undefined);
  if (!timeLimitResult.success) {
    return NextResponse.json(
      { success: false, error: timeLimitResult.error.issues[0]?.message ?? 'timeLimit must be a whole number of minutes.' },
      { status: 400 }
    );
  }

  // Resubmission cap for coding challenges (timed tests are always one attempt).
  const maxAttemptsResult = z.number().int().min(1).max(MAX_ATTEMPTS_CEILING).optional().safeParse(body.maxAttempts ?? undefined);
  if (!maxAttemptsResult.success) {
    return NextResponse.json(
      { success: false, error: `maxAttempts must be a whole number from 1 to ${MAX_ATTEMPTS_CEILING}.` },
      { status: 400 }
    );
  }

  let verifiedStages;
  if (body.stages !== undefined) {
    if (!await allowAuthoringAttempt(session.userId, req)) return NextResponse.json({ success: false, error: 'Too many verification runs. Try again shortly.' }, { status: 429 });
    const checked = await verifyStageDefinitions({ ...body, problemFormat }, body.stages);
    if (!checked.ok) return NextResponse.json({ success: false, error: checked.error }, { status: checked.status });
    verifiedStages = checked.stages;
    Object.assign(body, checked.stages[0]);
    Object.assign(validation.sanitizedInput!, { testCases: body.testCases, starterCode: body.starterCode });
  }
  let normalizedEnabledLanguages: string[] | undefined;
  let verifiedReference: { referenceSolution: string; referenceLanguage: string } | undefined;
  // A multi-file challenge's cases and read-only files (D-77).
  let workspaceFields: { testCases?: WorkspaceCase[]; dataFiles?: WorkspaceFile[] } = {};
  if (problemFormat === 'coding') {
    // Each template names its own languages, so shell is offered to DevOps only.
    const supportedLanguages: string[] = chosen.template?.languages ?? [...CHALLENGE_LANGUAGES];
    if (typeof body.language !== 'string' || !supportedLanguages.includes(body.language)) {
      return NextResponse.json({ success: false, error: LANGUAGE_ERROR }, { status: 400 });
    }
    const workspace = isWorkspaceKind(chosen.template?.kind);
    if (body.enabledLanguages !== undefined && (!Array.isArray(body.enabledLanguages) || body.enabledLanguages.length === 0)) {
      return NextResponse.json({ success: false, error: 'Choose one or more supported coding languages.' }, { status: 400 });
    }
    const enabledLanguages = Array.isArray(body.enabledLanguages) && body.enabledLanguages.length
      ? Array.from(new Set(body.enabledLanguages as unknown[])).filter((language): language is string => typeof language === 'string' && supportedLanguages.includes(language))
      : [body.language];
    if (enabledLanguages.length === 0 || enabledLanguages.length !== (Array.isArray(body.enabledLanguages) && body.enabledLanguages.length ? new Set(body.enabledLanguages).size : 1)) {
      return NextResponse.json({ success: false, error: 'Choose one or more supported coding languages.' }, { status: 400 });
    }
    if (body.gradingMode === 'function_signature' && (enabledLanguages.length !== 1 || enabledLanguages[0] !== 'java')) {
      return NextResponse.json({ success: false, error: 'Function-signature grading is currently available only for Java.' }, { status: 400 });
    }
    normalizedEnabledLanguages = enabledLanguages;
    const isFunctionGrading = body.gradingMode === 'function_signature';
    if (isFunctionGrading) {
      if (!Array.isArray(body.functionTestCases) || body.functionTestCases.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Function-signature problems require at least one function test case.' },
          { status: 400 }
        );
      }
    } else {
      if (!Array.isArray(body.testCases) || body.testCases.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Coding problems require at least one test case.' },
          { status: 400 }
        );
      }
    }
    // Bound grading work: every case is a runner execution on every Run/Submit,
    // and a request must finish within its sandbox's lifetime.
    const drafted = workspace ? workspaceDraft(chosen.template!.kind, body.language, body) : null;
    if (drafted && !drafted.ok) return NextResponse.json({ success: false, error: drafted.error }, { status: 400 });
    const casesResult = (isFunctionGrading ? functionTestCasesSchema : answeredTestCasesSchema)
      .safeParse(isFunctionGrading ? body.functionTestCases : body.testCases);
    if (!drafted && !casesResult.success) {
      const nothingExpected = casesResult.error.issues[0]?.message === NO_EXPECTED_OUTPUT_ERROR;
      return NextResponse.json(
        { success: false, error: nothingExpected ? NO_EXPECTED_OUTPUT_ERROR : TEST_CASES_ERROR },
        { status: 400 }
      );
    }

    const startingCodeError = startingCodeProblem(chosen.template, { enabledLanguages, gradingMode: body.gradingMode, starterCode: body.starterCode, testCases: body.testCases, stages: body.stages });
    if (startingCodeError) {
      return NextResponse.json({ success: false, code: 'STARTING_CODE_REQUIRED', error: startingCodeError }, { status: 400 });
    }

    // Publish only tests a reference solution passes. Re-run here; never trust a client "verified" flag.
    const referenceResult = referenceFieldsSchema.safeParse(body);
    const referenceLanguageOk = referenceResult.success && (isFunctionGrading
      ? referenceResult.data.referenceLanguage === 'java'
      : normalizedEnabledLanguages!.includes(referenceResult.data.referenceLanguage));
    if (!referenceResult.success || !referenceLanguageOk) {
      return NextResponse.json({ success: false, code: 'REFERENCE_REQUIRED', error: REFERENCE_REQUIRED }, { status: 400 });
    }
    // Verifying the reference solution runs it in the code runner, so publishing takes the
    // authoring budget — separate from a student's Run, so a mentor publishing
    // several challenges never eats into what students need during a test.
    if (!await allowAuthoringAttempt(session.userId, req)) {
      return NextResponse.json({ success: false, error: 'Too many verification runs. Try again shortly.' }, { status: 429 });
    }
    const workspaceSpec = drafted ? { templateKind: chosen.template!.kind, starterCode: body.starterCode, dataFiles: drafted.dataFiles, testCases: drafted.testCases } : null;
    const verification = workspaceSpec
      ? await recordExpectedOutputs(workspaceSpec, referenceResult.data.referenceSolution, referenceResult.data.referenceLanguage)
      : await verifyReferenceSolution(
        { gradingMode: body.gradingMode, testCases: body.testCases, functionTestCases: body.functionTestCases, functionName: body.functionName, parameters: body.parameters, returnType: body.returnType },
        referenceResult.data.referenceSolution,
        referenceResult.data.referenceLanguage,
      );
    if (verification.busy) return executionBusyResponse();
    if ('runnerError' in verification) return runnerErrorResponse(verification.runnerError);
    if (!verification.allPassed) {
      return NextResponse.json({ success: false, code: 'REFERENCE_FAILED', error: REFERENCE_FAILED, results: verification.results }, { status: 400 });
    }
    verifiedReference = referenceResult.data;
    const recorded = 'testCases' in verification ? verification.testCases as WorkspaceCase[] : undefined;
    if (drafted) workspaceFields = { testCases: recorded, dataFiles: drafted.dataFiles };

    // "Fix this" is only a task if the code students start from is broken: run
    // it the same way and require at least one test to fail.
    if (chosen.template?.startsFromCode) {
      const starting = await verifyReferenceSolution(workspaceSpec ? { ...workspaceSpec, testCases: recorded } : { gradingMode: body.gradingMode, testCases: body.testCases }, body.starterCode[enabledLanguages[0]], enabledLanguages[0]);
      if (starting.busy) return executionBusyResponse();
      if ('runnerError' in starting) return runnerErrorResponse(starting.runnerError);
      if (starting.allPassed) {
        return NextResponse.json({ success: false, code: 'STARTING_CODE_PASSES', error: STARTING_CODE_PASSES }, { status: 400 });
      }
    }
  }

  // Use sanitized input from validation (forces visibility='restricted', strips open-problem fields)
    const sanitized = validation.sanitizedInput!;
    const problem = await Problem.create({
      stages: verifiedStages,
      title: sanitized.title,
      description: sanitized.description,
      archetype: sanitized.archetype ?? null,
      difficulty: sanitized.difficulty
        ? sanitized.difficulty.charAt(0).toUpperCase() + sanitized.difficulty.slice(1).toLowerCase()
        : 'Medium',
      status: sanitized.status ?? 'open',
      visibility: sanitized.visibility, // always 'restricted' from validation
      sourceUrl: null,
      sourceLicence: null,
      sourceFetchedAt: null,
      hintsEnabled: false,
      requiredSkills: sanitized.requiredSkills ?? [],
      problemFormat,
      templateKind: chosen.template?.kind,
      ...answerFields,
      aiRound: chosen.aiRound,
      gradingMode: sanitized.gradingMode ?? 'stdin_stdout',
      functionName: sanitized.functionName,
      parameters: sanitized.parameters,
      returnType: sanitized.returnType,
      functionTestCases: sanitized.functionTestCases ?? [],
      language: problemFormat === 'coding' ? sanitized.language : undefined,
      enabledLanguages: problemFormat === 'coding' ? normalizedEnabledLanguages : undefined,
      starterCode: problemFormat === 'coding' && sanitized.starterCode && typeof sanitized.starterCode === 'object' ? sanitized.starterCode : undefined,
      testCases: problemFormat === 'coding' ? (workspaceFields.testCases ?? sanitized.testCases ?? []) : [],
      dataFiles: workspaceFields.dataFiles,
      companyId: session.role === 'hiring_manager' ? session.companyId : undefined,
      collegeIds: session.role === 'hiring_manager' ? body.collegeIds : undefined,
      collegeId: session.role === 'mentor' ? session.collegeId : undefined,
      timeLimit: timeLimitResult.data,
      maxAttempts: problemFormat === 'coding' ? (maxAttemptsResult.data ?? chosen.template?.defaultAttempts ?? DEFAULT_MAX_ATTEMPTS) : undefined,
      referenceSolution: verifiedReference?.referenceSolution,
      referenceLanguage: verifiedReference?.referenceLanguage,
      opensAt: scheduleResult.data.opensAt ? new Date(scheduleResult.data.opensAt) : undefined,
      closesAt: scheduleResult.data.closesAt ? new Date(scheduleResult.data.closesAt) : undefined,
      problemType: session.role === 'mentor' ? 'mentor_challenge' : 'company',
      postedBy: session.userId,
      postedByRole: session.role,
      createdAt: new Date(),
    });

  syncProblemNode({
    id: String((problem as any)._id),
    title: problem.title,
    archetype: problem.archetype,
    difficulty: problem.difficulty,
    status: problem.status,
    postedAt: problem.createdAt,
    companyId: problem.companyId,
    companyName: body.companyName ?? null,
    companyIndustry: body.companyIndustry ?? null,
    requiredSkills: problem.requiredSkills,
    visibility: (problem as any).visibility,
    sourceUrl: (problem as any).sourceUrl,
    sourceLicence: (problem as any).sourceLicence,
    sourceFetchedAt: (problem as any).sourceFetchedAt,
    isPublicPractice: (problem as any).visibility === 'open' || Boolean((problem as any).sourceUrl),
  }).catch((err: unknown) => {
    console.error('Neo4j graph sync failed for problem:', err);
  });

    const { stages: _stages, referenceSolution: _reference, quizKey: _quizKey, ...safeProblem } = (problem as any).toObject();
    return NextResponse.json({ success: true, problem: safeProblem }, { status: 201 });
  } catch (error) {
    // The database's own words name fields and values: they go to the log, never to the caller.
    console.error('Error creating problem:', error);
    return NextResponse.json({ success: false, error: 'The challenge could not be created. Please try again.' }, { status: 500 });
  }
}
