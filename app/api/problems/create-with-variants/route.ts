import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import Company from '@/models/company';
import { syncProblemNode } from '@/lib/graphSync';
import { requireAuth, AuthError } from '@/lib/auth';
import { validateCollegeIds } from '@/lib/collegeTargeting';
import { rankingServiceHeaders } from '@/lib/rankingService';
import { validateProblemCreateInput } from '@/lib/problemValidation';

export const runtime = 'nodejs';

const RANKING_SERVICE_URL = process.env.RANKING_SERVICE_URL ?? 'http://localhost:8001';
const MAX_VARIANTS = 5;

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  if (!session.emailVerified) {
    return NextResponse.json(
      { success: false, error: 'Please verify your email before posting problems. Check your inbox or request a new verification link.' },
      { status: 403 }
    );
  }

  await connectToDatabase();

  if (session.role === 'hiring_manager') {
    const companyExists = await Company.exists({ companyId: session.companyId });
    if (!companyExists) {
      return NextResponse.json(
        { success: false, error: 'Please complete company onboarding before posting problems.' },
        { status: 403 }
      );
    }
  }

  let body: {
    rawData: string;
    variantCount: number;
    difficulty: string;
    problemFormat?: 'open_ended' | 'coding';
    language?: 'python' | 'java';
    companyName?: string;
    companyIndustry?: string;
    collegeIds?: unknown;
    // Optional HM override — if provided, replaces the AI-extracted skills.
    requiredSkillsOverride?: { name: string; weight: number }[];
  };

  try {
    body = await readJson(req); if (body instanceof Response) return body;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON.' }, { status: 400 });
  }

    // Validate problem creation input: reject visibility:open and open-problem-only fields from clients
    const validation = validateProblemCreateInput({ ...body, role: session.role, difficulty: body.difficulty as 'Easy' | 'Medium' | 'Hard', collegeIds: body.collegeIds as string[] | undefined });
    if (!validation.valid) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

  let collegeIds: string[] | undefined;
  if (session.role === 'hiring_manager') {
    const collegeTargeting = await validateCollegeIds(body.collegeIds);
    if (!collegeTargeting.valid) {
      return NextResponse.json({ success: false, error: collegeTargeting.error }, { status: 400 });
    }
    collegeIds = collegeTargeting.ids;
  }

  if (!body.rawData?.trim()) {
    return NextResponse.json({ success: false, error: 'rawData is required.' }, { status: 400 });
  }
  if (!['Easy', 'Medium', 'Hard'].includes(body.difficulty)) {
    return NextResponse.json({ success: false, error: 'difficulty must be Easy, Medium, or Hard.' }, { status: 400 });
  }

  const variantCount = Math.min(Math.max(1, body.variantCount ?? 3), MAX_VARIANTS);

  // Call the ranking-service variant pipeline
  let aiResult: {
    coreChallenge: string;
    requiredSkills: { name: string; weight: number }[];
    rubric: string;
    datasetSummary: string;
    variants: { variantId: string; title: string; description: string; generationFailed?: boolean }[];
    problemFormat?: 'open_ended' | 'coding';
    language?: string;
    testCases?: { input: string; expectedOutput: string; hidden: boolean }[];
    referenceSolution?: string;
  };

  try {
    const pyRes = await fetch(`${RANKING_SERVICE_URL}/generate-variants`, {
      method: 'POST',
      headers: rankingServiceHeaders('application/json'),
      body: JSON.stringify({
        rawData: body.rawData,
        variantCount,
        problemFormat: body.problemFormat ?? 'open_ended',
        language: body.language ?? 'python',
      }),
    });
    if (!pyRes.ok) {
      const errText = await pyRes.text();
      console.error('Variant service error:', errText);
      return NextResponse.json(
        { success: false, error: 'Variant generation service failed.' },
        { status: 502 }
      );
    }
    aiResult = await pyRes.json();
  } catch (err) {
    console.error('Variant service unreachable:', err);
    return NextResponse.json(
      { success: false, error: 'Variant generation service is not reachable.' },
      { status: 502 }
    );
  }

  // HM override wins; otherwise use AI-extracted skills.
  const requiredSkills = body.requiredSkillsOverride ?? aiResult.requiredSkills;

  // Use first successfully-generated variant as canonical display fields, or fallback.
  const canonical = aiResult.variants.find((v) => !v.generationFailed) ?? aiResult.variants[0];

  await connectToDatabase();

  const isCoding = body.problemFormat === 'coding';

  // Use sanitized input from validation (forces visibility='restricted', strips open-problem fields)
    const sanitized = validation.sanitizedInput!;
    const problem = await Problem.create({
      title: canonical.title,
      description: canonical.description,
      difficulty: body.difficulty,
      status: sanitized.status ?? 'open',
      visibility: sanitized.visibility, // always 'restricted' from validation
      sourceUrl: null,
      sourceLicence: null,
      sourceFetchedAt: null,
      hintsEnabled: false,
      companyId: session.role === 'hiring_manager' ? session.companyId : undefined,
      collegeIds: session.role === 'hiring_manager' ? collegeIds : undefined,
      collegeId: session.role === 'mentor' ? session.collegeId : undefined,
      problemType: session.role === 'mentor' ? 'class_assignment' : 'company',
      problemFormat: isCoding ? 'coding' : 'open_ended',
      language: isCoding ? (body.language ?? 'python') : undefined,
      testCases: isCoding ? (aiResult.testCases ?? []) : [],
      referenceSolution: isCoding ? aiResult.referenceSolution : undefined,
      postedBy: session.userId,
      postedByRole: session.role,
      requiredSkills,
      rubric: aiResult.rubric,
      datasetSummary: aiResult.datasetSummary,
      variants: aiResult.variants,
      createdAt: new Date(),
    });

  syncProblemNode({
    id: String((problem as any)._id),
    title: problem.title,
    difficulty: problem.difficulty,
    status: problem.status,
    postedAt: problem.createdAt,
    companyId: problem.companyId,
    companyName: body.companyName ?? null,
    companyIndustry: body.companyIndustry ?? null,
    requiredSkills: problem.requiredSkills,
  }).catch((err: unknown) => {
    console.error('Neo4j graph sync failed for problem:', err);
  });

  // Return the full AI result alongside the saved doc so the HM can review
  // extracted skills and re-POST with requiredSkillsOverride before finalising.
  return NextResponse.json(
    {
      success: true,
      problem,
      ai: {
        coreChallenge: aiResult.coreChallenge,
        datasetSummary: aiResult.datasetSummary,
        rubric: aiResult.rubric,
        requiredSkillsExtracted: aiResult.requiredSkills,
        variants: aiResult.variants,
        problemFormat: problem.problemFormat,
        testCases: isCoding ? aiResult.testCases : undefined,
      },
    },
    { status: 201 }
  );
}
