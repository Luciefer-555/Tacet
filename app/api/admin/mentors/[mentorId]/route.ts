import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';

export const runtime = 'nodejs';

const decisionSchema = z.object({ decision: z.enum(['approve', 'reject']) }).strict();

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
  const update = parsed.data.decision === 'approve'
    ? {
        $set: {
          mentorApprovalStatus: 'approved',
          approvedBy: new Types.ObjectId(admin.userId),
          approvedAt: new Date(),
        },
      }
    : {
        $set: { mentorApprovalStatus: 'rejected' },
        $unset: { approvedBy: 1, approvedAt: 1 },
      };
  const mentor = await User.findOneAndUpdate(
    { _id: mentorId, role: 'mentor' },
    update,
    { new: true, runValidators: true }
  ).select('username mentorApprovalStatus approvedBy approvedAt').lean();

  if (!mentor) return NextResponse.json({ success: false, error: 'Mentor not found.' }, { status: 404 });
  return NextResponse.json({
    success: true,
    mentor: {
      id: mentor._id.toString(),
      name: mentor.username,
      mentorApprovalStatus: mentor.mentorApprovalStatus,
      approvedBy: mentor.approvedBy?.toString(),
      approvedAt: mentor.approvedAt,
    },
  });
}
