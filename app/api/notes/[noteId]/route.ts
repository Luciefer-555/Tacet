import { Types } from 'mongoose';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, AuthError } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { readJson } from '@/lib/http';
import Note from '@/models/note';

const MAX_BODY_BYTES = 100 * 1024;

const updateNoteSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  content: z.string().max(50_000).optional(),
  contentFormat: z.enum(['text', 'html']).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { error: 'Provide a title or content to update.' });

function rejectOversizeBody(request: Request): NextResponse | null {
  const header = request.headers.get('content-length');
  if (header && Number.isFinite(Number(header)) && Number(header) > MAX_BODY_BYTES) {
    return NextResponse.json({ success: false, error: 'Request body exceeds the 100 KB limit.' }, { status: 413 });
  }
  return null;
}

async function getSession() {
  try {
    return await requireAuth(['student']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }
}

function isAuthResponse(value: Awaited<ReturnType<typeof getSession>>): value is AuthError {
  return value instanceof AuthError;
}

async function noteParams(params: Promise<{ noteId: string }>) {
  const { noteId } = await params;
  return Types.ObjectId.isValid(noteId) ? noteId : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  try {
    const session = await getSession();
    if (isAuthResponse(session)) return session;
    const noteId = await noteParams(params);
    if (!noteId) return NextResponse.json({ success: false, error: 'Note not found.' }, { status: 404 });

    await connectToDatabase();
    const note = await Note.findOne({ _id: noteId, userId: session.userId }).lean();
    if (!note) return NextResponse.json({ success: false, error: 'Note not found.' }, { status: 404 });

    return NextResponse.json({ success: true, note: {
      id: note._id.toString(), title: note.title, content: note.content, contentFormat: note.contentFormat ?? 'text', createdAt: note.createdAt, updatedAt: note.updatedAt,
    } });
  } catch (error) {
    console.error('Notes API GET by ID failed:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  try {
    const session = await getSession();
    if (isAuthResponse(session)) return session;
    const tooLarge = rejectOversizeBody(request);
    if (tooLarge) return tooLarge;

    const payload = await readJson(request);
    if (payload instanceof Response) return payload;
    const parsed = updateNoteSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid note.' }, { status: 400 });
    }

    const noteId = await noteParams(params);
    if (!noteId) return NextResponse.json({ success: false, error: 'Note not found.' }, { status: 404 });
    await connectToDatabase();
    const note = await Note.findOneAndUpdate(
      { _id: noteId, userId: session.userId },
      { $set: parsed.data },
      { new: true, runValidators: true }
    ).lean();
    if (!note) return NextResponse.json({ success: false, error: 'Note not found.' }, { status: 404 });

    return NextResponse.json({ success: true, note: {
      id: note._id.toString(), title: note.title, content: note.content, contentFormat: note.contentFormat ?? 'text', createdAt: note.createdAt, updatedAt: note.updatedAt,
    } });
  } catch (error) {
    console.error('Notes API PATCH failed:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  try {
    const session = await getSession();
    if (isAuthResponse(session)) return session;
    const noteId = await noteParams(params);
    if (!noteId) return NextResponse.json({ success: false, error: 'Note not found.' }, { status: 404 });

    await connectToDatabase();
    const note = await Note.findOneAndDelete({ _id: noteId, userId: session.userId });
    if (!note) return NextResponse.json({ success: false, error: 'Note not found.' }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Notes API DELETE failed:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
