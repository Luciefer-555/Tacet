import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';

export const runtime = 'nodejs';

/**
 * Approve or revoke a company, admin only (Phase A step 7).
 *
 * `revoke` sets the account back to pending and `reject` closes it; both take
 * effect on the company's next request, because `getSession` re-reads the
 * status from the database rather than trusting the session token.
 */
const decisionSchema = z.object({ decision: z.enum(['approve', 'reject', 'revoke']) }).strict();

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ hiringManagerId: string }> }
) {
  let admin;
  try {
    admin = await requireAuth(['admin']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const { hiringManagerId } = await params;
  if (!Types.ObjectId.isValid(hiringManagerId)) {
    return NextResponse.json({ success: false, error: 'Company not found.' }, { status: 404 });
  }

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid decision.' },
      { status: 400 }
    );
  }

  await connectToDatabase();
  const update = parsed.data.decision === 'approve'
    ? {
        $set: {
          companyApprovalStatus: 'approved',
          approvedBy: new Types.ObjectId(admin.userId),
          approvedAt: new Date(),
        },
      }
    : {
        $set: { companyApprovalStatus: parsed.data.decision === 'reject' ? 'rejected' : 'pending' },
        $unset: { approvedBy: 1, approvedAt: 1 },
      };

  const company = await User.findOneAndUpdate(
    { _id: hiringManagerId, role: 'hiring_manager' },
    update,
    { new: true, runValidators: true }
  ).select('username companyId companyApprovalStatus approvedBy approvedAt').lean();

  if (!company) return NextResponse.json({ success: false, error: 'Company not found.' }, { status: 404 });

  return NextResponse.json({
    success: true,
    company: {
      id: company._id.toString(),
      name: company.username,
      companyId: company.companyId,
      companyApprovalStatus: company.companyApprovalStatus,
      approvedBy: company.approvedBy?.toString(),
      approvedAt: company.approvedAt,
    },
  });
}
