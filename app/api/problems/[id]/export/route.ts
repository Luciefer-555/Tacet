import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { exportDbRows, findOwnedDbProblem } from '@/lib/dbReviewSubmissions';
import { exportRankedRows, findOwnedProblem } from '@/lib/reviewSubmissions';
import { rankedListCsv } from '@/lib/rankedExport';

/**
 * GET: the owner's ranked list as CSV (rank, name, USN or email, pass %, attempts
 * used, AI score, flags, last submitted). Owner-scoped via lib/scope; no code and
 * no test data. Users have no USN field yet, so the column holds the email.
 * A SQL or MongoDB challenge exports the same columns.
 */
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;
  if (!Types.ObjectId.isValid(id)) {
    return NextResponse.json({ success: false, error: 'Invalid problem ID format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const coding = await findOwnedProblem(session, id);
    const database = coding ? null : await findOwnedDbProblem(session, id);
    if (!coding && !database) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    const csv = rankedListCsv(database ? await exportDbRows(database, session.role) : await exportRankedRows(coding as any, session.role));
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="challenge-${id}-ranking.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Error exporting ranked list:', error);
    return NextResponse.json({ success: false, error: 'Export failed.' }, { status: 500 });
  }
}
