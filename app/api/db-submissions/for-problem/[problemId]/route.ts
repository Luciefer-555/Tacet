import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import DbSubmission from '@/models/dbSubmission';
import DbProblem from '@/models/dbProblem';
import '@/models/user';
import { integrityByStudent } from '@/lib/integrityStore';
import { blindCandidateLabel, blindStudentFields } from '@/lib/blindReview';
import { requireAuth, AuthError } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(
  _req: Request,
  context: { params: Promise<{ problemId: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;

  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();

    if ((session.role === 'hiring_manager' && !session.companyId) ||
        (session.role === 'mentor' && !session.collegeId)) {
      return NextResponse.json({ success: false, error: 'Database problem not found.' }, { status: 404 });
    }
    const ownerScope = session.role === 'hiring_manager'
      ? { companyId: session.companyId }
      : { postedBy: new Types.ObjectId(session.userId), postedByRole: 'mentor', collegeId: session.collegeId };
    const problem = (await DbProblem.findOne({ _id: problemId, ...ownerScope }).lean()) as any;
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Database problem not found.' }, { status: 404 });
    }

    // Database challenges have no shortlist, so a company never reads who wrote a query.
    const studentFields = blindStudentFields(session.role);
    const blind = studentFields === '_id';
    const rawSubmissions = await DbSubmission.find({ problemId: problem._id })
      .populate('studentId', studentFields)
      .sort({ submittedAt: -1 })
      .lean();

    const integrity = await integrityByStudent(
      problem._id,
      (rawSubmissions as Array<{ studentId?: { _id?: unknown } }>).map((row) => String(row.studentId?._id ?? '')),
    );
    const submissions = rawSubmissions.map((s: any) => ({
      _id: s._id,
      id: s._id.toString(),
      studentName: blind ? blindCandidateLabel(null) : s.studentId?.username ?? 'Anonymous',
      studentCollege: s.studentId?.collegeName ?? '',
      query: s.query,
      actualResult: s.actualResult,
      passed: s.passed,
      error: s.error ?? null,
      status: s.status,
      submittedAt: s.submittedAt,
      integrity: integrity.get(String(s.studentId?._id ?? '')) ?? null,
    }));

    return NextResponse.json({ success: true, submissions });
  } catch (error) {
    console.error('Error fetching DB submissions for problem:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch DB submissions.' }, { status: 500 });
  }
}
