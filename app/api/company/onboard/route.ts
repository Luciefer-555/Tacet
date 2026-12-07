import { NextResponse } from 'next/server';
import { z } from 'zod';
import path from 'path';
import fs from 'fs/promises';
import { connectToDatabase } from '@/lib/mongodb';
import Company from '@/models/company';
import { requireAuth, AuthError } from '@/lib/auth';
import { ALLOWED_UPLOAD_EXTENSIONS, hasValidUploadSignature } from '@/lib/uploadSecurity';

export const runtime = 'nodejs';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads', 'company-logos');
const ALLOWED_IMAGE_TYPES: string[] = ALLOWED_UPLOAD_EXTENSIONS.filter((ext) => ['png', 'jpg', 'jpeg', 'webp'].includes(ext));
const MAX_LOGO_SIZE_BYTES = 5 * 1024 * 1024; // 5MB limit
const MAX_MULTIPART_SIZE_BYTES = MAX_LOGO_SIZE_BYTES + 64 * 1024;

/**
 * The text fields of the multipart form. The logo itself is checked separately,
 * by extension and by file signature.
 *
 * `website` is stored and later rendered as a link, so it is normalised to an
 * http(s) URL rather than kept as free text: `javascript:` in that field would
 * otherwise be stored cross-site scripting. A bare host such as example.com is
 * still accepted, so the form does not start rejecting what people type.
 * Both optional fields are capped, because nothing else bounds what reaches the
 * company document.
 */
const onboardSchema = z.object({
  name: z.string().trim().min(1, 'Company name is required.').max(120, 'Company name is too long.'),
  website: z
    .string()
    .trim()
    .max(200, 'Website URL is too long.')
    .transform((value) => (value === '' ? null : value))
    .refine((value) => {
      if (value === null) return true;
      try {
        const url = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) ? value : `https://${value}`);
        return url.protocol === 'http:' || url.protocol === 'https:';
      } catch {
        return false;
      }
    }, 'Website must be a valid http or https URL.')
    .transform((value) => {
      if (value === null) return null;
      return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) ? value : `https://${value}`;
    })
    .nullable()
    .optional(),
  description: z
    .string()
    .trim()
    .max(2000, 'Description is too long.')
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['hiring_manager']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  if (!session.companyId) {
    return NextResponse.json(
      { success: false, error: 'No companyId found on session.' },
      { status: 400 }
    );
  }

  const contentType = req.headers.get('content-type') || '';
  if (!contentType.includes('multipart/form-data')) {
    return NextResponse.json(
      { success: false, error: 'Request must be multipart/form-data with company logo.' },
      { status: 400 }
    );
  }

  const contentLength = Number(req.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_SIZE_BYTES) {
    return NextResponse.json({ success: false, error: 'Logo upload exceeds the 5MB size limit.' }, { status: 413 });
  }

  const formData = await req.formData();
  const logoFile = formData.get('logo') as File | null;

  // Only strings are read out of the form: a File in a text field is rejected
  // rather than stringified into the company record.
  const textField = (key: string) => {
    const value = formData.get(key);
    return typeof value === 'string' ? value : undefined;
  };
  const parsed = onboardSchema.safeParse({
    name: textField('name'),
    website: textField('website'),
    description: textField('description'),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Company name is required.' },
      { status: 400 }
    );
  }
  const { name, website, description } = parsed.data;

  if (!logoFile) {
    return NextResponse.json(
      { success: false, error: 'Company logo upload is required.' },
      { status: 400 }
    );
  }

  if (logoFile.size > MAX_LOGO_SIZE_BYTES) {
    return NextResponse.json(
      { success: false, error: 'Logo file exceeds the 5MB size limit.' },
      { status: 413 }
    );
  }

  const ext = (logoFile.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.includes(ext)) {
    return NextResponse.json(
      {
        success: false,
        error: `Unsupported logo image format: .${ext}. Allowed formats: ${ALLOWED_IMAGE_TYPES.join(', ')}`,
      },
      { status: 400 }
    );
  }

  const buffer = Buffer.from(await logoFile.arrayBuffer());
  if (!hasValidUploadSignature(buffer, ext)) {
    return NextResponse.json({ success: false, error: 'Logo contents do not match the file extension.' }, { status: 400 });
  }

  await connectToDatabase();

  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const sanitizedFilename = `${session.userId}_${Date.now()}.${ext}`;
  const savedFilePath = path.join(UPLOAD_DIR, sanitizedFilename);
  await fs.writeFile(savedFilePath, buffer);
  const logoUrl = `/uploads/company-logos/${sanitizedFilename}`;

  const company = await Company.findOneAndUpdate(
    { companyId: session.companyId },
    {
      companyId: session.companyId,
      name,
      logoUrl,
      website: website ?? null,
      description: description ?? null,
      createdBy: session.userId,
      createdAt: new Date(),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return NextResponse.json(
    {
      success: true,
      company,
    },
    { status: 201 }
  );
}
