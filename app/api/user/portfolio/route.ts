import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireAuth, AuthError } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { PORTFOLIO_HEADLINE_MAX, PORTFOLIO_MAX_ITEMS, passPercent } from '@/lib/portfolio';
import { loadPortfolioCandidates, loadPortfolioOwner, savePortfolioSettings } from '@/lib/portfolioStore';

export const runtime = 'nodejs';

/**
 * A student's own portfolio settings and the submissions they could publish.
 * Student-only and self-scoped: lib/portfolioStore.ts queries by session id, so
 * there is no id a client could supply to read someone else's work.
 */
export async function GET() {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  try {
    await connectToDatabase();
    const owner = await loadPortfolioOwner(session.userId);
    if (!owner) {
      return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    }
    const candidates = await loadPortfolioCandidates(session.userId);

    return NextResponse.json({
      success: true,
      portfolio: owner.settings,
      maxItems: PORTFOLIO_MAX_ITEMS,
      candidates: candidates.map((submission) => ({
        submissionId: String(submission._id),
        title: submission.problem?.title ?? 'Untitled challenge',
        difficulty: submission.problem?.difficulty ?? null,
        language: submission.language,
        passPercent: typeof submission.correctnessScore === 'number' ? passPercent(submission.correctnessScore) : null,
        attemptsUsed: submission.attemptsUsed,
        submittedAt: submission.submittedAt,
      })),
    });
  } catch (error) {
    console.error('Error loading portfolio:', error);
    return NextResponse.json({ success: false, error: 'Failed to load your portfolio.' }, { status: 500 });
  }
}

const updatePortfolioSchema = z
  .object({
    enabled: z.boolean().optional(),
    headline: z.string().trim().max(PORTFOLIO_HEADLINE_MAX).optional(),
    includedSubmissionIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(PORTFOLIO_MAX_ITEMS).optional(),
  })
  .strict();

export async function PATCH(request: Request) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = updatePortfolioSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || 'Invalid input' },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();
    const portfolio = await savePortfolioSettings(session.userId, parsed.data);
    return NextResponse.json({ success: true, portfolio });
  } catch (error) {
    console.error('Error saving portfolio:', error);
    return NextResponse.json({ success: false, error: 'Failed to save your portfolio.' }, { status: 500 });
  }
}
