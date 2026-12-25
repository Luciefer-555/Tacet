import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import DbProblem from '@/models/dbProblem';
import { requireAuth, AuthError } from '@/lib/auth';
import { listOwnedChallenges } from '@/lib/challengeList';
import { brandOf, companyBrands } from '@/lib/companyProfileStore';
import { parseReviewPage } from '@/lib/reviewPaging';
import { getStudentProblemScope } from '@/lib/studentProblemVisibility';

export const runtime = 'nodejs';

/** A student's problems, or ?page=&pageSize= of the challenges a company or mentor owns. */
export async function GET(request: Request) {
  let session;
  try {
    session = await requireAuth(['student', 'hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  await connectToDatabase();

  if (session.role === 'student') {
    const scope = await getStudentProblemScope(session.userId, session.collegeId, session.emailVerified);
    const [standardProblems, dbProblems] = await Promise.all([
      Problem.find(scope).select('title problemFormat companyId createdAt visibility sourceUrl sourceLicence').sort({ createdAt: -1 }).lean(),
      DbProblem.find(scope).select('title dbType companyId createdAt visibility').sort({ createdAt: -1 }).lean(),
    ]);
    const brands = await companyBrands([...standardProblems, ...dbProblems].map((problem) => problem.companyId));
    const problems = [
      ...standardProblems.map((problem: any) => ({
        id: String(problem._id),
        title: problem.title,
        format: problem.problemFormat || 'open_ended',
        ...brandOf(brands, problem.companyId),
        postedAt: problem.createdAt,
        visibility: problem.visibility || 'restricted',
        sourceUrl: problem.sourceUrl ?? null,
        sourceLicence: problem.sourceLicence ?? null,
      })),
      ...dbProblems.map((problem) => ({
        id: String(problem._id),
        title: problem.title,
        format: problem.dbType === 'sql' ? 'sql' : 'mongodb',
        ...brandOf(brands, problem.companyId),
        postedAt: problem.createdAt,
        // Database problems can be open practice too since item 9b; a hardcoded
        // 'restricted' here labelled every one of them wrongly in the student list.
        visibility: problem.visibility || 'restricted',
        sourceUrl: null,
        sourceLicence: null,
      })),
    ].sort((a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime());
    return NextResponse.json({ success: true, problems });
  }

  const paging = parseReviewPage(new URL(request.url).searchParams);
  if (!paging) {
    return NextResponse.json({ success: false, error: 'page must be 1 or more and pageSize from 1 to 100.' }, { status: 400 });
  }
  return NextResponse.json({ success: true, ...await listOwnedChallenges(session, paging.page, paging.pageSize) });
}
