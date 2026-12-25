import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import DbProblem from '@/models/dbProblem';
import Company from '@/models/company';
import { requireAuth, AuthError } from '@/lib/auth';
import { executeSqlQuery, gradeMongoQuery, GraderUnavailableError } from '@/lib/dbSandbox';
import { allowAuthoringAttempt } from '@/lib/recoveryRateLimit';
import { validateCollegeIds } from '@/lib/collegeTargeting';
import { validateSeedDefinition } from '@/lib/datasetValidation';
import { SCHEDULE_ORDER_ERROR, scheduleFieldsSchema, scheduleOutOfOrder } from '@/lib/challengeSchedule';
import { pilotCreationRefusal } from '@/lib/pilotMode';
import { resolveCreateTemplate } from '@/lib/problemTemplates';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const pilotRefusal = pilotCreationRefusal(session.role, 'database', process.env);
  if (pilotRefusal) return NextResponse.json(pilotRefusal.body, { status: pilotRefusal.status });

  if (!session.emailVerified) {
    return NextResponse.json(
      { success: false, error: 'Please verify your email before posting problems.' },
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

  let body: any;
  try {
    body = await readJson(req); if (body instanceof Response) return body;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  let collegeIds: string[] | undefined;
  if (session.role === 'hiring_manager') {
    const collegeTargeting = await validateCollegeIds(body.collegeIds);
    if (!collegeTargeting.valid) {
      return NextResponse.json({ success: false, error: collegeTargeting.error }, { status: 400 });
    }
    collegeIds = collegeTargeting.ids;
  }

  const {
    title,
    description,
    difficulty = 'Medium',
    dbType,
    schemaDefinition,
    referenceQuery,
    resultComparisonMode = 'unordered',
    problemType = 'company',
  } = body;

  const scheduleResult = scheduleFieldsSchema.safeParse({ opensAt: body.opensAt, closesAt: body.closesAt });
  if (!scheduleResult.success || scheduleOutOfOrder(scheduleResult.data?.opensAt, scheduleResult.data?.closesAt)) {
    return NextResponse.json({ success: false, error: scheduleResult.success ? SCHEDULE_ORDER_ERROR : 'opensAt and closesAt must be ISO date-times.' }, { status: 400 });
  }

  if (!title?.trim() || !description?.trim()) {
    return NextResponse.json({ success: false, error: 'Title and description are required.' }, { status: 400 });
  }

  if (!dbType || !['sql', 'mongodb'].includes(dbType)) {
    return NextResponse.json({ success: false, error: 'dbType must be "sql" or "mongodb".' }, { status: 400 });
  }

  const chosen = resolveCreateTemplate(body, dbType);
  if (!chosen.ok) return NextResponse.json(chosen.body, { status: 400 });

  if (!schemaDefinition?.trim()) {
    return NextResponse.json({ success: false, error: 'schemaDefinition is required.' }, { status: 400 });
  }

  const seedError = validateSeedDefinition(dbType, schemaDefinition);
  if (seedError) return NextResponse.json({ success: false, error: seedError }, { status: 400 });

  if (!referenceQuery?.trim()) {
    return NextResponse.json({ success: false, error: 'referenceQuery is required.' }, { status: 400 });
  }

  if (!['ordered', 'unordered'].includes(resultComparisonMode)) {
    return NextResponse.json({ success: false, error: 'resultComparisonMode must be "ordered" or "unordered".' }, { status: 400 });
  }

  // Verifying the reference query runs it in the sandbox, so it takes the
  // authoring budget. That budget is separate from a student's Run so a mentor
  // publishing several challenges in a sitting never eats into what students
  // need during a test.
  if (!await allowAuthoringAttempt(session.userId, req)) {
    return NextResponse.json({ success: false, error: 'Too many verification runs. Try again shortly.' }, { status: 429 });
  }

  // Cross-verify reference query against schemaDefinition live
  let expectedResult: any[] = [];
  try {
    if (dbType === 'sql') {
      const execRes = await executeSqlQuery({
        schemaDefinition,
        query: referenceQuery,
      });
      if (!execRes.success || execRes.error) {
        return NextResponse.json(
          { success: false, error: `Reference SQL query failed to execute: ${execRes.error}` },
          { status: 400 }
        );
      }
      expectedResult = execRes.results;
    } else {
      // MongoDB
      const execRes = await gradeMongoQuery({
        schemaDefinition,
        studentQuery: referenceQuery,
        comparisonMode: resultComparisonMode,
      });
      if (execRes.error) {
        return NextResponse.json(
          { success: false, error: `Reference MongoDB query failed to execute: ${execRes.error}` },
          { status: 400 }
        );
      }
      expectedResult = execRes.actualResult;
    }
  } catch (err: any) {
    // The author's query was never judged, so it is not reported as wrong.
    if (err instanceof GraderUnavailableError) {
      return NextResponse.json({ success: false, code: 'RUNNER_UNAVAILABLE', error: err.message }, { status: 503, headers: { 'Retry-After': '30' } });
    }
    return NextResponse.json(
      { success: false, error: `Verification of reference query failed: ${err.message}` },
      { status: 400 }
    );
  }

  await connectToDatabase();

  const newProblem = await DbProblem.create({
    title: title.trim(),
    description: description.trim(),
    difficulty,
    dbType,
    schemaDefinition: schemaDefinition.trim(),
    referenceQuery: referenceQuery.trim(),
    expectedResult,
    resultComparisonMode,
    status: 'open',
    // Public practice is the seeder's business, never a client's: written
    // literally here so no future field spread can carry 'open' in from a
    // request body. The coding create route does the same.
    visibility: 'restricted',
    postedBy: session.userId,
    postedByRole: session.role,
    problemType: session.role === 'mentor' ? 'mentor_challenge' : problemType,
    companyId: session.role === 'hiring_manager' ? session.companyId : undefined,
    collegeIds: session.role === 'hiring_manager' ? collegeIds : undefined,
    collegeId: session.role === 'mentor' ? session.collegeId : null,
    opensAt: scheduleResult.data.opensAt ? new Date(scheduleResult.data.opensAt) : undefined,
    closesAt: scheduleResult.data.closesAt ? new Date(scheduleResult.data.closesAt) : undefined,
  });

  return NextResponse.json(
    {
      success: true,
      problem: {
        _id: newProblem._id,
        title: newProblem.title,
        description: newProblem.description,
        difficulty: newProblem.difficulty,
        dbType: newProblem.dbType,
        schemaDefinition: newProblem.schemaDefinition,
        resultComparisonMode: newProblem.resultComparisonMode,
        status: newProblem.status,
        expectedResult: newProblem.expectedResult,
      },
    },
    { status: 201 }
  );
}
