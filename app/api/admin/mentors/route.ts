import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireAuth(['admin']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  await connectToDatabase();
  const mentors = await User.find({ role: 'mentor', mentorApprovalStatus: 'pending' })
    .select('username email collegeName collegeId joinedAt')
    .sort({ joinedAt: 1 })
    .lean();

  return NextResponse.json({
    success: true,
    mentors: mentors.map((mentor) => ({
      id: mentor._id.toString(),
      name: mentor.username,
      email: mentor.email,
      collegeName: mentor.collegeName,
      collegeId: mentor.collegeId,
      signedUpAt: mentor.joinedAt,
    })),
  });
}
