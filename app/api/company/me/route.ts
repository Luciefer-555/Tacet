import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { loadCompanyProfile } from '@/lib/companyProfileStore';
import { connectToDatabase } from '@/lib/mongodb';

export const runtime = 'nodejs';

/** The signed-in company's own profile. The company comes from the session, never from the request. */
export async function GET() {
  let session;
  try {
    session = await requireAuth(['hiring_manager']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  if (!session.companyId) {
    return NextResponse.json({ success: true, hasCompany: false, company: null });
  }

  await connectToDatabase();
  const company = await loadCompanyProfile(session.companyId);
  return NextResponse.json({ success: true, hasCompany: Boolean(company), company });
}
