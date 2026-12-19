import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { readJson } from '@/lib/http';
import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { approvalDecisionSchema } from '@/lib/accountApproval';
import { decideApproval } from '@/lib/accountApprovalStore';

export const runtime = 'nodejs';

const decisionSchema = approvalDecisionSchema('mentor');

/**
 * Approve or reject a mentor, admin only. A rejection needs a reason, which is
 * emailed to the mentor. Repeating a decision that is already in effect
 * changes nothing and sends nothing (`changed: false`).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ mentorId: string }> }
) {
  let admin;
  try {
    admin = await requireAuth(['admin']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const { mentorId } = await params;
  if (!Types.ObjectId.isValid(mentorId)) {
    return NextResponse.json({ success: false, error: 'Mentor not found.' }, { status: 404 });
  }

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid decision.' }, { status: 400 });
  }

  await connectToDatabase();
  const result = await decideApproval({
    kind: 'mentor',
    subjectId: mentorId,
    decision: parsed.data.decision,
    reason: parsed.data.reason,
    adminId: admin.userId,
  });

  if (result.status === 'not_found') {
    return NextResponse.json({ success: false, error: 'Mentor not found.' }, { status: 404 });
  }
  const { subject } = result;
  return NextResponse.json({
    success: true,
    changed: result.status === 'changed',
    emailSent: result.status === 'changed' ? result.emailSent : false,
    mentor: {
      id: subject.id,
      name: subject.name,
      mentorApprovalStatus: subject.status,
      approvedBy: subject.approvedBy,
      approvedAt: subject.approvedAt,
      reason: subject.reason,
    },
  });
}
