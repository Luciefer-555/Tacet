import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import Company from '@/models/company';
import { syncProblemNode } from '@/lib/graphSync';
import { requireAuth, AuthError } from '@/lib/auth';
import { validateCollegeIds } from '@/lib/collegeTargeting';
import { rankingServiceHeaders } from '@/lib/rankingService';
import { validateProblemCreateInput } from '@/lib/problemValidation';
import { pilotCreationRefusal } from '@/lib/pilotMode';

export const runtime = 'nodejs';

const RANKING_SERVICE_URL = process.env.RANKING_SERVICE_URL ?? 'http://localhost:8001';
const MAX_VARIANTS = 5;
const MAX_RAW_DATA_CHARS = 20_000;

/**
 * The request body. `requiredSkillsOverride` matters most here: it is written
 * straight into the problem document and then feeds ranking, so an unbounded
 * array of arbitrary weights would skew every score computed against this
 * challenge. Names and weights are bounded, and the weight floor matches
 * RequiredSkillSchema's `min: 0` in models/problem.ts.
 *
 * `collegeIds` stays unknown on purpose: validateCollegeIds checks it against
 * the colleges that actually exist, which a shape check here cannot do.
 */
const createWithVariantsSchema = z.object({
  rawData: z.string().trim().min(1, 'rawData is required.').max(MAX_RAW_DATA_CHARS, 'rawData is too long.'),
  variantCount: z.number().int('variantCount must be a whole number.').min(1).max(MAX_VARIANTS).optional(),
  difficulty: z.enum(['Easy', 'Medium', 'Hard'], { message: 'difficulty must be Easy, Medium, or Hard.' }),
  problemFormat: z.enum(['open_ended', 'coding']).optional(),
  language: z.enum(['python', 'java']).optional(),
  companyName: z.string().trim().max(200).optional(),
  companyIndustry: z.string().trim().max(200).optional(),
  collegeIds: z.unknown().optional(),
  requiredSkillsOverride: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'A skill name is required.').max(80, 'A skill name is too long.'),
        weight: z.number().finite('A skill weight must be a number.').min(0, 'A skill weight cannot be negative.').max(10),
      }),
    )
    .min(1, 'requiredSkillsOverride cannot be empty.')
    .max(20, 'Too many required skills.')
    .optional(),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  // Refused whatever the format: AI variants are not part of the pilot.
  const pilotRefusal = pilotCreationRefusal(session.role, 'ai_variants', process.env);
  if (pilotRefusal) return NextResponse.json(pilotRefusal.body, { status: pilotRefusal.status });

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

  const payload = await readJson(req);
  if (payload instanceof Response) return payload;

  // The raw payload goes to validateProblemCreateInput first, because its job is
  // to reject fields a client must not send (visibility: open, open-problem-only
  // fields) and the schema below would strip them before it could see them.
  const raw = (payload ?? {}) as Record<string, unknown>;
  const validation = validateProblemCreateInput({
    ...raw,
    role: session.role,
    difficulty: raw.difficulty as 'Easy' | 'Medium' | 'Hard',
    collegeIds: raw.collegeIds as string[] | undefined,
  });
  if (!validation.valid) {
    return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
  }

  const parsed = createWithVariantsSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid request body.' },
      { status: 400 },
    );
  }
  const body = parsed.data;

  let collegeIds: string[] | undefined;
  if (session.role === 'hiring_manager') {
    const collegeTargeting = await validateCollegeIds(body.collegeIds);
    if (!collegeTargeting.valid) {
      return NextResponse.json({ success: false, error: collegeTargeting.error }, { status: 400 });
    }
    collegeIds = collegeTargeting.ids;
  }

  const variantCount = body.variantCount ?? 3;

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
      problemType: session.role === 'mentor' ? 'mentor_challenge' : 'company',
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
