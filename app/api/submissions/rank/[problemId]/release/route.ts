import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { readBoundedBody } from '@/lib/http';
import { findOwnedProblem } from '@/lib/reviewSubmissions';
import { releaseResults, unavailableConfirmationRows } from '@/lib/rankSweep';

export const runtime = 'nodejs';

const notFound = () => NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

const MAX_BODY_BYTES = 64 * 1024;
/** The most AI-unavailable submissions one confirmation can name. */
const MAX_ACKNOWLEDGED = 2000;

// Optional. Without a body the release asks for a confirmation whenever an
// AI-unavailable submission is eligible (D-65).
const releaseSchema = z.object({
  acknowledgedUnavailableIds: z
    .array(z.string().refine((id) => Types.ObjectId.isValid(id), 'Each acknowledged id must be a submission id.'))
    .max(MAX_ACKNOWLEDGED)
    .optional(),
}).strict();

async function readReleaseBody(request: Request): Promise<z.infer<typeof releaseSchema> | Response> {
  const bytes = await readBoundedBody(request, MAX_BODY_BYTES);
  if (bytes instanceof Response) return bytes;
  const text = new TextDecoder().decode(bytes).trim();
  let payload: unknown = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
    }
  }
  const parsed = releaseSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  }
  return parsed.data;
}

/**
 * Release a challenge's ranked results to its students (D-53). One click.
 *
 * Server-side role and ownership check: the owning mentor or hiring manager
 * only, through findOwnedProblem (lib/scope ownedProblemFilter). Anyone else,
 * a student included, gets the same 404 as for a challenge that does not
 * exist. The release is written once with an ApprovalAudit record; a second
 * click changes nothing and answers 200 with alreadyReleased.
 *
 * Submissions whose AI review is unavailable (D-65) do not block it, but the
 * first click answers 409 with code confirm_ai_unavailable and their list; the
 * owner confirms by sending that list back as acknowledgedUnavailableIds.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ problemId: string }> },
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const { problemId } = await context.params;
  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }

  const body = await readReleaseBody(request);
  if (body instanceof Response) return body;

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, problemId);
    if (!problem) return notFound();

    const id = (problem as { _id: unknown })._id;
    const outcome = await releaseResults(id, { userId: session.userId }, {
      acknowledgedUnavailableIds: body.acknowledgedUnavailableIds,
    });
    switch (outcome.status) {
      case 'released':
        return NextResponse.json({ success: true, released: true, alreadyReleased: false, releasedAt: outcome.releasedAt });
      case 'already_released':
        return NextResponse.json({ success: true, released: true, alreadyReleased: true, releasedAt: outcome.releasedAt });
      case 'ranking_running':
        return NextResponse.json(
          { success: false, error: 'Ranking is still running. Release once it finishes.' },
          { status: 409 },
        );
      case 'judge_failed':
        return NextResponse.json(
          {
            success: false,
            error: `The AI judge could not score ${outcome.count} submission(s) yet. Ranking tries them again automatically; release once that has finished, or retry ranking now.`,
          },
          { status: 409 },
        );
      case 'ranking_failed':
        return NextResponse.json(
          {
            success: false,
            error: `Ranking could not be completed for ${outcome.count} submission(s). Retry ranking before you release results.`,
          },
          { status: 409 },
        );
      case 'needs_confirmation':
        return NextResponse.json(
          {
            success: false,
            code: 'confirm_ai_unavailable',
            error: `AI review is unavailable for ${outcome.unavailable.length} submission(s). Their test results stand. Confirm to release without an AI review for them.`,
            unavailable: await unavailableConfirmationRows(id, outcome.unavailable.map((row) => row.submissionId), session.role),
          },
          { status: 409 },
        );
      case 'nothing_to_release':
        return NextResponse.json(
          { success: false, error: 'Nothing has been ranked yet, so there is nothing to release.' },
          { status: 409 },
        );
      case 'not_found':
        return notFound();
    }
  } catch {
    console.error('Releasing ranked results failed.');
    return NextResponse.json({ success: false, error: 'Could not release the results. Try again.' }, { status: 500 });
  }
}
