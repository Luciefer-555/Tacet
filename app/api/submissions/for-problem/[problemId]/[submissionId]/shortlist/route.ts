import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';

import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { findOwnedDbProblem } from '@/lib/dbReviewSubmissions';
import { findOwnedProblem, setSubmissionShortlisted } from '@/lib/reviewSubmissions';
import DbSubmission from '@/models/dbSubmission';
import Submission from '@/models/submission';

export const runtime = 'nodejs';

const notFound = () => NextResponse.json({ success: false, error: 'Submission not found.' }, { status: 404 });

const bodySchema = z.object({ shortlisted: z.boolean() }).strict();

/**
 * Shortlist a candidate, or take them off the shortlist (Phase A step 8).
 *
 * Shortlisting is what reveals the student to the company: until then the
 * company sees the work and a candidate number. The challenge may be a coding
 * one or a SQL or MongoDB one; both follow the same rules.
 *
 * Owner only, through `ownedProblemFilter` (`lib/scope`), so a company cannot
 * shortlist on another company's problem — and the refusal is the same generic
 * 404 whether the problem belongs to someone else or does not exist.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ problemId: string; submissionId: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const { problemId, submissionId } = await context.params;
  if (!Types.ObjectId.isValid(problemId) || !Types.ObjectId.isValid(submissionId)) {
    return NextResponse.json({ success: false, error: 'Invalid id format.' }, { status: 400 });
  }

  const body = await readJson(request, 2 * 1024);
  if (body instanceof Response) return body;
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Send { "shortlisted": true } or false.' },
      { status: 400 }
    );
  }

  await connectToDatabase();
  const coding = await findOwnedProblem(session, problemId);
  const problem = coding ?? await findOwnedDbProblem(session, problemId);
  if (!problem) return notFound();

  const submission = await setSubmissionShortlisted(
    problem as { _id: unknown },
    submissionId,
    session.userId,
    parsed.data.shortlisted,
    coding ? Submission : DbSubmission,
  );
  if (!submission) return notFound();

  return NextResponse.json({ success: true, submission });
}
