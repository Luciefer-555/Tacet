import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import Company from '@/models/company';
import { requireAuth, AuthError } from '@/lib/auth';
import { studentEmailVerificationGate, EMAIL_VERIFICATION_REQUIRED_CODE } from '@/lib/emailVerificationGate';

export const runtime = 'nodejs';

/**
 * GET /api/problems/open
 *
 * Returns all open (public practice) coding problems visible to any verified student.
 * Never exposes hidden test cases, reference solutions, or other tenant data.
 */
export async function GET() {
  let session;
  try {
    session = await requireAuth(['student', 'hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  // Unverified students cannot access open problems (public practice)
  const gate = studentEmailVerificationGate(session.role, session.emailVerified, session.emailVerificationLegacy);
  if (!gate.allowed) {
    return NextResponse.json(gate.body, { status: gate.status });
  }

  await connectToDatabase();

  const problems = await Problem.find({ visibility: 'open', status: 'open' })
    .select('title difficulty problemFormat companyId sourceUrl sourceLicence sourceCompany createdAt')
    .sort({ createdAt: -1 })
    .lean();

  if (problems.length === 0) {
    return NextResponse.json({ success: true, problems: [] });
  }

  const problemIds = problems.map((p) => String(p._id));
  const companyIds = problems.map((p) => p.companyId).filter(Boolean) as string[];

  const [submissionCounts, companies] = await Promise.all([
    Submission.aggregate([
      { $match: { problemId: { $in: problemIds } } },
      { $group: { _id: '$problemId', count: { $sum: 1 } } },
    ]),
    companyIds.length > 0
      ? Company.find({ companyId: { $in: companyIds } }).select('companyId name').lean()
      : Promise.resolve([]),
  ]);

  const countMap: Record<string, number> = {};
  for (const row of submissionCounts) {
    if (row._id) countMap[String(row._id)] = row.count;
  }

  const companyNames = new Map((companies as { companyId: string; name: string }[]).map((c) => [c.companyId, c.name]));

  const result = problems.map((p) => ({
    id: String(p._id),
    title: p.title,
    difficulty: p.difficulty,
    format: p.problemFormat || 'coding',
    companyName: p.sourceCompany ?? (p.companyId ? (companyNames.get(p.companyId) ?? null) : null),
    sourceUrl: p.sourceUrl ?? null,
    sourceLicence: p.sourceLicence ?? null,
    submissionCount: countMap[String(p._id)] ?? 0,
    createdAt: p.createdAt,
  }));

  return NextResponse.json({ success: true, problems: result });
}
