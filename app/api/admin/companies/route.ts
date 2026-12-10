import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';

export const runtime = 'nodejs';

/**
 * Companies awaiting approval, admin only (Phase A step 7).
 *
 * A hiring manager with no recorded status is pending — a company that was
 * never reviewed has not been approved — so this lists both the explicit
 * pending records and the ones with no field at all.
 */
export async function GET() {
  try {
    await requireAuth(['admin']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  await connectToDatabase();
  const companies = await User.find({
    role: 'hiring_manager',
    $or: [{ companyApprovalStatus: 'pending' }, { companyApprovalStatus: { $exists: false } }],
  })
    .select('username email companyId joinedAt companyApprovalStatus')
    .sort({ joinedAt: 1 })
    .lean();

  return NextResponse.json({
    success: true,
    companies: companies.map((company) => ({
      id: company._id.toString(),
      name: company.username,
      email: company.email,
      companyId: company.companyId,
      signedUpAt: company.joinedAt,
      companyApprovalStatus: company.companyApprovalStatus ?? 'pending',
    })),
  });
}
