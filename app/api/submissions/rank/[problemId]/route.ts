import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import Submission from '@/models/submission';
import Problem from '@/models/problem';
import { requireAuth, AuthError } from '@/lib/auth';
import { rankingServiceHeaders } from '@/lib/rankingService';
import { syncSubmission } from '@/lib/graphSync';
import { filterRankingResults } from '@/lib/rankingResultPolicy';

const RANKING_SERVICE_URL = process.env.RANKING_SERVICE_URL ?? 'http://localhost:8001';

export async function POST(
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
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    const ownerScope = session.role === 'hiring_manager'
      ? { companyId: session.companyId }
      : { postedBy: new Types.ObjectId(session.userId), postedByRole: 'mentor', collegeId: session.collegeId };
    const problem = await Problem.findOne({ _id: problemId, ...ownerScope }).lean();
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    const isCoding = (problem as any).problemFormat === 'coding';
    // Coding: rank each student's best attempt once it passes at least one test.
    // 0% submissions stay visible but unranked. A better resubmit resets a scored
    // submission to 'submitted' (rankStale), so re-ranking picks it up here.
    const eligibility = isCoding
      ? { correctnessScore: { $gt: 0 }, status: { $in: ['submitted', 'failed_gate'] } }
      : { status: 'submitted' };
    const unscored = await Submission.find({ problemId, ...eligibility })
      .select('_id studentId content code language testResults submittedAt')
      .lean();

    if (unscored.length === 0) {
      return NextResponse.json({ success: true, message: 'No unscored submissions to rank.', ranked: [] });
    }

    const rankingResponse = await fetch(`${RANKING_SERVICE_URL}/rank`, {
      method: 'POST',
      headers: rankingServiceHeaders('application/json'),
      body: JSON.stringify({
        problem: {
          title: (problem as any).title,
          description: (problem as any).description,
          requiredSkills: (problem as any).requiredSkills ?? [],
          problemFormat: (problem as any).problemFormat ?? 'open_ended',
          language: (problem as any).language ?? null,
        },
        submissions: unscored.map((s: any) => ({
          id: s._id.toString(),
          content: isCoding ? (s.code ?? '') : (s.content ?? ''),
          code: s.code ?? null,
          language: s.language ?? null,
          // The ranking model needs correctness context, never the hidden
          // cases, expected output, or the student's raw execution output.
          testResults: (s.testResults ?? []).map((result: any) => ({
            passed: Boolean(result.passed),
            hidden: Boolean(result.hidden),
          })),
        })),
      }),
    });

    if (!rankingResponse.ok) {
      return NextResponse.json(
        { success: false, error: 'Ranking service failed to respond.' },
        { status: 502 }
      );
    }

    const { results } = await rankingResponse.json();
    const sorted = filterRankingResults(results, unscored.map((submission: any) => submission._id.toString()));

    const updated = [];
    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      const rank = i + 1;

      const ranked = unscored.find((submission: any) => submission._id.toString() === r.submissionId) as any;
      // submittedAt pins the best attempt that was scored; a better attempt that
      // arrived mid-ranking keeps its own unscored state instead of this score.
      const updatedDoc = await Submission.findOneAndUpdate(
        { _id: r.submissionId, problemId, status: { $ne: 'scored' }, submittedAt: ranked?.submittedAt },
        {
          aiScore: r.finalScore,
          aiRationale: r.rationale,
          aiFlags: r.flags,
          rankStale: false,
          status: 'scored',
        },
        { new: true }
      ).select('-attempts').lean();

      if (updatedDoc) {
        updated.push({ ...updatedDoc, rank, flags: r.flags });

        syncSubmission({
          id: (updatedDoc as any)._id.toString(),
          studentId: (updatedDoc as any).studentId.toString(),
          problemId,
          aiScore: r.finalScore,
          rank,
          submittedAt: (updatedDoc as any).submittedAt,
        }).catch((err: unknown) => {
          console.error('Neo4j sync failed for ranked submission:', err);
        });
      }
    }

    return NextResponse.json({ success: true, ranked: updated });
  } catch (error) {
    console.error('Error ranking submissions:', error);
    return NextResponse.json({ success: false, error: 'Failed to rank submissions.' }, { status: 500 });
  }
}
