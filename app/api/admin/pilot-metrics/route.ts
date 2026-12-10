import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth';
import { loadPilotMetrics } from '@/lib/pilotMetricsStore';

export const runtime = 'nodejs';

/**
 * Pilot instrumentation, admin only (Phase A step 4).
 *
 * Counts only: `lib/pilotMetricsStore.ts` aggregates in the database and
 * `lib/pilotMetrics.ts` shapes the counts, so no student row, submission body,
 * name, email, company id or ObjectId is ever loaded, let alone returned.
 */
export async function GET() {
  try {
    await requireAuth(['admin']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const metrics = await loadPilotMetrics();
  return NextResponse.json({ success: true, metrics });
}
