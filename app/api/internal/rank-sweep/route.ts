import { NextResponse } from 'next/server';

import { connectToDatabase } from '@/lib/mongodb';
import { isSweepAuthorized, sweepBatchSize } from '@/lib/rankSweepAuth';
import { runRankSweep } from '@/lib/rankSweep';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The deadline sweep (D-53), called by the host cron every few minutes:
 * rank challenges whose deadline has passed and tell their owners when the
 * draft is ready. See DEPLOY.md for the crontab line.
 *
 * Machine to machine, so there is no user session and lib/access does not
 * apply: the caller is authenticated by the shared RANK_SWEEP_SECRET instead
 * (lib/rankSweepAuth), and an unset secret refuses everything. Caddy answers
 * /api/internal/* with a 404 before it reaches the app, and a request that
 * still arrives with proxy headers is refused here too.
 *
 * The refusal is the same 401 whatever the reason, and the header value is
 * never logged.
 */
export async function POST(request: Request) {
  if (!isSweepAuthorized(request.headers)) {
    return NextResponse.json({ success: false, error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    await connectToDatabase();
    const result = await runRankSweep({ batch: sweepBatchSize() });
    return NextResponse.json({ success: true, ...result });
  } catch {
    console.error('Rank sweep failed; the next cron run will try again.');
    return NextResponse.json({ success: false, error: 'Sweep failed.' }, { status: 500 });
  }
}
