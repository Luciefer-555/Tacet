import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs/promises';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { openableAnswerFile } from '@/lib/uploadedAnswers';

export const runtime = 'nodejs';
const MIME_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const INLINE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'pdf']);
const UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads');
const ALLOWED_DIRECTORIES = new Set(['company-logos', 'submissions']);
const FILENAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

/**
 * /uploads/answers/<submission id>   an uploaded answer, as a reviewer is given it
 * /uploads/submissions/<file name>   the same file by its stored name
 * /uploads/company-logos/<file name>
 */
export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  let session;
  try { session = await requireAuth(); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  try {
    const segments = (await params).path || [];
    if (segments.length !== 2) return new NextResponse('Bad request', { status: 400 });
    let [sub, name] = segments;
    const bySubmissionId = sub === 'answers';
    if (bySubmissionId) {
      await connectToDatabase();
      const stored = await openableAnswerFile(session, { submissionId: name });
      if (!stored) return new NextResponse('Not found', { status: 404 });
      [sub, name] = ['submissions', stored];
    }
    if (!ALLOWED_DIRECTORIES.has(sub) || !name || name.includes('..') || name.includes('%') || name.includes('\\') || name.includes('/') || name.includes('\0') || name.startsWith('/') || !FILENAME_PATTERN.test(name)) {
      return new NextResponse('Bad request', { status: 400 });
    }
    const ext = path.extname(name).slice(1).toLowerCase();
    const contentType = MIME_TYPES[ext];
    if (!contentType) return new NextResponse('Bad request', { status: 400 });
    const resolved = path.resolve(UPLOAD_ROOT, sub, name);
    if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) return new NextResponse('Bad request', { status: 400 });
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat?.isFile()) return new NextResponse('Not found', { status: 404 });
    const [realRoot, realPath] = await Promise.all([fs.realpath(UPLOAD_ROOT).catch(() => null), fs.realpath(resolved).catch(() => null)]);
    if (!realRoot || !realPath || !realPath.startsWith(realRoot + path.sep)) return new NextResponse('Not found', { status: 404 });
    if (sub === 'submissions' && !bySubmissionId) {
      await connectToDatabase();
      if (!await openableAnswerFile(session, { name })) return new NextResponse('Not found', { status: 404 });
    }
    return new NextResponse(await fs.readFile(realPath), {
      status: 200,
      headers: {
        'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox',
        'Cache-Control': sub === 'submissions' ? 'private, no-store' : 'private, max-age=300',
        'Content-Disposition': `${INLINE_EXTENSIONS.has(ext) ? 'inline' : 'attachment'}; filename="${sub === 'submissions' ? `answer.${ext}` : name}"`,
      },
    });
  } catch (err) {
    console.error('Error serving upload:', err instanceof Error ? err.message : 'unknown error');
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}
