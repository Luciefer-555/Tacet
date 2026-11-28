import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import Company from '@/models/company';
import Class from '@/models/class';
import { syncProblemNode } from '@/lib/graphSync';
import { requireAuth, AuthError } from '@/lib/auth';
import { validateCollegeIds } from '@/lib/collegeTargeting';
import { validateProblemCreateInput } from '@/lib/problemValidation';
import { z } from 'zod';
import { DEFAULT_MAX_ATTEMPTS, MAX_ATTEMPTS_CEILING } from '@/lib/submissionAttempts';

const MAX_TEST_CASES = 50;
const MAX_CASE_TEXT = 32 * 1024;
const stdinTestCasesSchema = z.array(z.object({
  input: z.string().max(MAX_CASE_TEXT),
  expectedOutput: z.string().max(MAX_CASE_TEXT),
  hidden: z.boolean().optional(),
})).min(1).max(MAX_TEST_CASES);
const functionTestCasesSchema = z.array(z.object({
  inputs: z.record(z.string(), z.unknown()),
  expectedOutput: z.unknown(),
  hidden: z.boolean().optional(),
}).refine((testCase) => JSON.stringify(testCase).length <= 2 * MAX_CASE_TEXT)).min(1).max(MAX_TEST_CASES);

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

    // Validate problem creation input: reject visibility:open and open-problem-only fields from clients
    const validation = validateProblemCreateInput({ ...body, role: session.role });
    if (!validation.valid) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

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
        { success: false, error: 'Cannot create a class assignment for a different college than your own.' },
        { status: 403 }
      );
    }
    // If classId provided, verify mentor owns that class
    if (body.classId) {
      const classDoc = await Class.findById(body.classId);
      if (!classDoc || classDoc.mentorId.toString() !== session.userId) {
        return NextResponse.json(
          { success: false, error: 'Class not found or you do not own this class.' },
          { status: 403 }
        );
      }
    }
  }

  // Coding-problem validation
  const problemFormat = body.problemFormat ?? 'open_ended';
  let normalizedEnabledLanguages: string[] | undefined;
  if (problemFormat === 'coding') {
    if (!body.language || !['python', 'java', 'c', 'cpp'].includes(body.language)) {
      return NextResponse.json(
        { success: false, error: 'Coding problems require language to be "python", "java", "c", or "cpp".' },
        { status: 400 }
      );
    }
    const supportedLanguages = ['java', 'c', 'cpp', 'python'];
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
    // Bound grading work: every case is a Judge0 run on every Run/Submit, and a
    // request must finish within its Judge0 slot lease.
    const casesResult = (isFunctionGrading ? functionTestCasesSchema : stdinTestCasesSchema)
      .safeParse(isFunctionGrading ? body.functionTestCases : body.testCases);
    if (!casesResult.success) {
      return NextResponse.json(
        { success: false, error: `Test cases: at most ${MAX_TEST_CASES} per problem, each input and expected output at most 32 KB.` },
        { status: 400 }
      );
    }
  }

  // Resubmission cap for coding challenges (timed tests are always one attempt).
  const maxAttemptsResult = z.number().int().min(1).max(MAX_ATTEMPTS_CEILING).optional().safeParse(body.maxAttempts ?? undefined);
  if (!maxAttemptsResult.success) {
    return NextResponse.json(
      { success: false, error: `maxAttempts must be a whole number from 1 to ${MAX_ATTEMPTS_CEILING}.` },
      { status: 400 }
    );
  }

  // Use sanitized input from validation (forces visibility='restricted', strips open-problem fields)
    const sanitized = validation.sanitizedInput!;
    const problem = await Problem.create({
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
      gradingMode: sanitized.gradingMode ?? 'stdin_stdout',
      functionName: sanitized.functionName,
      parameters: sanitized.parameters,
      returnType: sanitized.returnType,
      functionTestCases: sanitized.functionTestCases ?? [],
      language: problemFormat === 'coding' ? sanitized.language : undefined,
      enabledLanguages: problemFormat === 'coding' ? normalizedEnabledLanguages : undefined,
      starterCode: problemFormat === 'coding' && sanitized.starterCode && typeof sanitized.starterCode === 'object' ? sanitized.starterCode : undefined,
      testCases: problemFormat === 'coding' ? (sanitized.testCases ?? []) : [],
      companyId: session.role === 'hiring_manager' ? session.companyId : undefined,
      collegeIds: session.role === 'hiring_manager' ? body.collegeIds : undefined,
      collegeId: session.role === 'mentor' ? session.collegeId : undefined,
      classId: session.role === 'mentor' && sanitized.classId ? sanitized.classId : undefined,
      timeLimit: sanitized.timeLimit ? Number(sanitized.timeLimit) : undefined,
      maxAttempts: problemFormat === 'coding' ? (maxAttemptsResult.data ?? DEFAULT_MAX_ATTEMPTS) : undefined,
      opensAt: sanitized.opensAt ? new Date(sanitized.opensAt) : undefined,
      problemType: session.role === 'mentor' ? 'class_assignment' : 'company',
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

    return NextResponse.json({ success: true, problem: (problem as any).toObject() }, { status: 201 });
  } catch (error: any) {
    console.error('Error creating problem:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal server error' }, { status: 500 });
  }
}
