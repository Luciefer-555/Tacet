import { NextResponse } from 'next/server';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { COMPANY_DESCRIPTION_MAX, COMPANY_IMAGE_MAX_BYTES, COMPANY_NAME_MAX, companyImageType } from '@/lib/companyImages';
import { saveCompanyProfile, type CompanyPicture } from '@/lib/companyProfileStore';
import { readBoundedBody } from '@/lib/http';
import { stripImageMetadata } from '@/lib/imageMetadata';

export const runtime = 'nodejs';

/** A logo, a banner and the text fields. */
const MAX_FORM_BYTES = 2 * COMPANY_IMAGE_MAX_BYTES + 64 * 1024;

/**
 * The text fields of the multipart form. The pictures are checked separately,
 * by lib/companyImages.
 *
 * `website` is stored and later rendered as a link, so it is normalised to an
 * http(s) URL rather than kept as free text: `javascript:` in that field would
 * otherwise be stored cross-site scripting. A bare host such as example.com is
 * still accepted, so the form does not start rejecting what people type.
 * Both optional fields are capped, because nothing else bounds what reaches the
 * company document.
 */
const onboardSchema = z.object({
  name: z.string().trim().min(1, 'Company name is required.').max(COMPANY_NAME_MAX, 'Company name is too long.'),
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
    .max(COMPANY_DESCRIPTION_MAX, 'Description is too long.')
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
  removeLogo: z.literal('true').optional(),
  removeBanner: z.literal('true').optional(),
});

const refuse = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

/** The picture under this field, undefined when none was chosen, or the refusal. */
async function pictureFrom(form: FormData, kind: 'logo' | 'banner'): Promise<CompanyPicture | undefined | Response> {
  const file = form.get(kind);
  if (file === null) return undefined;
  if (typeof file === 'string') return refuse(400, `The ${kind} must be a file.`);
  // What a browser sends for a file field left empty.
  if (file.size === 0 && file.name === '') return undefined;
  if (file.size > COMPANY_IMAGE_MAX_BYTES) return refuse(413, `The ${kind} is larger than 1 MB.`);
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = companyImageType(bytes, file.type, file.name);
  if (!contentType) return refuse(400, `The ${kind} must be a PNG or JPEG picture.`);
  const clean = stripImageMetadata(bytes, contentType);
  if (!clean) return refuse(400, `The ${kind} could not be read. Save it again as a PNG or JPEG.`);
  return { contentType, bytes: clean };
}

/** Save the signed-in company's own profile. The company comes from the session, never from the form. */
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
      { success: false, error: 'Request must be multipart/form-data.' },
      { status: 400 }
    );
  }

  const body = await readBoundedBody(req, MAX_FORM_BYTES);
  if (body instanceof Response) return body;
  let formData: FormData;
  try {
    formData = await new Response(new Uint8Array(body), { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    return refuse(400, 'The form could not be read.');
  }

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
    removeLogo: textField('removeLogo'),
    removeBanner: textField('removeBanner'),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Company name is required.' },
      { status: 400 }
    );
  }
  const { name, website, description, removeLogo, removeBanner } = parsed.data;

  const logo = await pictureFrom(formData, 'logo');
  if (logo instanceof Response) return logo;
  const banner = await pictureFrom(formData, 'banner');
  if (banner instanceof Response) return banner;

  await connectToDatabase();
  const company = await saveCompanyProfile(session.companyId, session.userId, {
    name,
    website: website ?? null,
    description: description ?? null,
    logo,
    banner,
    removeLogo: removeLogo === 'true',
    removeBanner: removeBanner === 'true',
  });
  return NextResponse.json({ success: true, company });
}
