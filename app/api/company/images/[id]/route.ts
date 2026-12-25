import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { loadCompanyImage } from '@/lib/companyProfileStore';
import { connectToDatabase } from '@/lib/mongodb';

export const runtime = 'nodejs';

/**
 * A company's logo or banner, for anyone signed in: students see it on the
 * company's challenges. The type was checked when it was stored, and the
 * headers stop a browser from treating it as anything but a picture.
 */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requireAuth();
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;
  await connectToDatabase();
  const image = await loadCompanyImage(id);
  if (!image) return NextResponse.json({ success: false, error: 'Image not found.' }, { status: 404 });

  return new NextResponse(new Uint8Array(image.bytes), {
    headers: {
      'Content-Type': image.contentType,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      // The address changes whenever the picture does.
      'Cache-Control': 'private, max-age=86400',
    },
  });
}
