import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { SKILL_AXES } from '@/lib/skillProfile';
import { loadSkillProfile, setSkillProfileVisibility } from '@/lib/skillProfileStore';

/**
 * The student's own profile, and their choice about who sees it (spec 7).
 *
 * The profile is private until the student turns it on, and the axes they list
 * in hiddenAxes are hidden from every other viewer while staying visible to
 * them. Only a student has a profile, so only a student may call this.
 */
const visibilitySchema = z
  .object({
    public: z.boolean().optional(),
    hiddenAxes: z.array(z.enum(SKILL_AXES)).max(SKILL_AXES.length).optional(),
  })
  .strict()
  .refine((body) => body.public !== undefined || body.hiddenAxes !== undefined, {
    message: 'Nothing to change.',
  });

export async function GET() {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  await connectToDatabase();
  const outcome = await loadSkillProfile(session, session.userId);
  if (!outcome.allowed) {
    return NextResponse.json({ success: false, error: 'Profile not found.' }, { status: outcome.status ?? 404 });
  }

  return NextResponse.json({ success: true, isOwner: true, student: outcome.student, profile: outcome.profile });
}

export async function PATCH(request: Request) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  // readJson returns the parsed body, or a 400 Response for malformed JSON.
  const body = await readJson(request, 4 * 1024);
  if (body instanceof Response) return body;

  const parsed = visibilitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid visibility settings.' }, { status: 400 });
  }

  await connectToDatabase();
  const saved = await setSkillProfileVisibility(session.userId, {
    isPublic: parsed.data.public,
    hiddenAxes: parsed.data.hiddenAxes,
  });

  return NextResponse.json({ success: true, skillProfile: saved });
}
