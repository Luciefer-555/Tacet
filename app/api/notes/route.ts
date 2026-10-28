import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { readJson } from '@/lib/http';
import Note from '@/models/note';

const MAX_BODY_BYTES = 100 * 1024;
const MAX_NOTES_PER_USER = 200;

const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(120),
  content: z.string().max(50_000).default(''),
  contentFormat: z.enum(['text', 'html']).default('text'),
}).strict();

function rejectOversizeBody(request: Request): NextResponse | null {
  const header = request.headers.get('content-length');
  if (header && Number.isFinite(Number(header)) && Number(header) > MAX_BODY_BYTES) {
    return NextResponse.json({ success: false, error: 'Request body exceeds the 100 KB limit.' }, { status: 413 });
  }
  return null;
}

export async function GET() {
  try {
    const session = await requireAuth(['student']);

    await connectToDatabase();
    const notes = await Note.find({ userId: session.userId })
      .select('title createdAt updatedAt')
      .sort({ updatedAt: -1 })
      .lean();

    return NextResponse.json({ success: true, notes: notes.map(({ _id, title, createdAt, updatedAt }) => ({
      id: _id.toString(), title, createdAt, updatedAt,
    })) });
  } catch (error) {
    if (error instanceof AuthError) return error;
    console.error('Notes API GET failed:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireAuth(['student']);

    const tooLarge = rejectOversizeBody(request);
    if (tooLarge) return tooLarge;

    const payload = await readJson(request);
    if (payload instanceof Response) return payload;
    const parsed = createNoteSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid note.' }, { status: 400 });
    }

    await connectToDatabase();
    if (await Note.countDocuments({ userId: session.userId }) >= MAX_NOTES_PER_USER) {
      return NextResponse.json({ success: false, error: 'A user can have at most 200 notes.' }, { status: 409 });
    }

    const note = await Note.create({ ...parsed.data, userId: session.userId });
    return NextResponse.json({ success: true, note: {
      id: note._id.toString(), title: note.title, content: note.content, contentFormat: note.contentFormat ?? 'text', createdAt: note.createdAt, updatedAt: note.updatedAt,
    } }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return error;
    console.error('Notes API POST failed:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
