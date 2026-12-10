import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { exportRankedRows, findOwnedProblem } from '@/lib/reviewSubmissions';
import { rankedListCsv } from '@/lib/rankedExport';

/**
 * GET: the owner's ranked list as CSV (rank, name, USN or email, pass %, attempts
 * used, AI score, flags, last submitted). Owner-scoped via lib/scope; no code and
 * no test data. Users have no USN field yet, so the column holds the email.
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
    const problem = await findOwnedProblem(session, id);
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    const csv = rankedListCsv(await exportRankedRows(problem as any, session.role));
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
