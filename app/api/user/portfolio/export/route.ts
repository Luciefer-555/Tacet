import { NextResponse } from 'next/server';

import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { buildPortfolioRepo } from '@/lib/portfolio';
import { loadPortfolioCandidates, loadPortfolioOwner } from '@/lib/portfolioStore';

export const runtime = 'nodejs';

/**
 * Hand the student their own portfolio as a ready-to-push git repository.
 *
 * POST, not GET: building the archive is the student's explicit action, so it is
 * never triggered by a link preview or a crawler. The zip goes to the student's
 * browser and nowhere else — the server sends a solution to no third party.
 */
export async function POST() {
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

    if (!owner.settings.enabled) {
      return NextResponse.json(
        { success: false, error: 'Turn your portfolio on before exporting it.' },
        { status: 400 }
      );
    }

    const candidates = await loadPortfolioCandidates(session.userId);
    const { fileName, zip, itemCount } = buildPortfolioRepo(
      { username: owner.username, headline: owner.settings.headline, profileId: owner.profileId },
      owner.settings,
      candidates
    );

    if (!zip || itemCount === 0) {
      return NextResponse.json(
        { success: false, error: 'Choose at least one solution to include.' },
        { status: 400 }
      );
    }

    return new NextResponse(new Uint8Array(zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
        'X-Portfolio-Items': String(itemCount),
      },
    });
  } catch (error) {
    console.error('Error exporting portfolio:', error);
    return NextResponse.json({ success: false, error: 'Failed to build your portfolio export.' }, { status: 500 });
  }
}
