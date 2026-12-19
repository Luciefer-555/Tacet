import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { readJson } from '@/lib/http';
import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { approvalDecisionSchema } from '@/lib/accountApproval';
import { decideApproval } from '@/lib/accountApprovalStore';

export const runtime = 'nodejs';

/**
 * Approve, reject or revoke a company, admin only (Phase A step 7).
 *
 * `revoke` sets the account back to pending and `reject` closes it; both take
 * effect on the company's next request, because `getSession` re-reads the
 * status from the database rather than trusting the session token. A
 * rejection needs a reason, which is emailed to the company. Repeating a
 * decision already in effect changes nothing and sends nothing.
 */
const decisionSchema = approvalDecisionSchema('company');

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
  const result = await decideApproval({
    kind: 'company',
    subjectId: hiringManagerId,
    decision: parsed.data.decision,
    reason: parsed.data.reason,
    adminId: admin.userId,
  });

  if (result.status === 'not_found') {
    return NextResponse.json({ success: false, error: 'Company not found.' }, { status: 404 });
  }
  const { subject } = result;
  return NextResponse.json({
    success: true,
    changed: result.status === 'changed',
    emailSent: result.status === 'changed' ? result.emailSent : false,
    company: {
      id: subject.id,
      name: subject.name,
      companyId: subject.companyId,
      companyApprovalStatus: subject.status,
      approvedBy: subject.approvedBy,
      approvedAt: subject.approvedAt,
      reason: subject.reason,
    },
  });
}
