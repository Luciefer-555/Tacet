import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth';
import { pendingCompanyNames } from '@/lib/companyProfileStore';
import { connectToDatabase } from '@/lib/mongodb';
import Company from '@/models/company';
import User from '@/models/user';

export const runtime = 'nodejs';

/**
 * Companies awaiting approval, admin only (Phase A step 7).
 *
 * A hiring manager with no recorded status is pending — a company that was
 * never reviewed has not been approved — so this lists both the explicit
 * pending records and the ones with no field at all. `names` are the new names
 * approved companies asked for, decided on PATCH /api/admin/company-names/:companyId.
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
    .select('username email companyId joinedAt companyApprovalStatus emailVerified')
    .sort({ joinedAt: 1 })
    .lean();

  const [current, names] = await Promise.all([
    Company.find({ companyId: { $in: companies.map((company) => company.companyId) } }).select('companyId name').lean(),
    pendingCompanyNames(),
  ]);
  const nameById = new Map(current.map((company) => [company.companyId, company.name]));

  return NextResponse.json({
    success: true,
    names,
    companies: companies.map((company) => ({
      id: company._id.toString(),
      name: company.username,
      email: company.email,
      companyId: company.companyId,
      companyName: nameById.get(company.companyId ?? '') ?? null,
      emailVerified: company.emailVerified === true,
      signedUpAt: company.joinedAt,
      companyApprovalStatus: company.companyApprovalStatus ?? 'pending',
    })),
  });
}
