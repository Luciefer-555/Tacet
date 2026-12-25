import { hasValidUploadSignature } from './uploadSecurity';

/** Small on purpose: these are stored in the database and shown at a few dozen pixels. */
export const COMPANY_IMAGE_MAX_BYTES = 1024 * 1024;

export const COMPANY_NAME_MAX = 120;
export const COMPANY_DESCRIPTION_MAX = 500;

export type CompanyImageType = 'image/png' | 'image/jpeg';

const TYPE_BY_EXTENSION: Record<string, CompanyImageType> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/**
 * The type of an uploaded picture, or null to refuse it. PNG and JPEG only: an
 * SVG can carry script. The bytes decide, and the file's name and declared type
 * must both agree with them.
 */
export function companyImageType(bytes: Buffer, declaredType: string, filename: string): CompanyImageType | null {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase() ?? '';
  const type = TYPE_BY_EXTENSION[extension];
  if (!type || declaredType !== type || !hasValidUploadSignature(bytes, extension)) return null;
  return type;
}

/**
 * A stored logo or banner address, or null for the default. Only pictures kept
 * by lib/companyProfileStore qualify. Logos uploaded before that lived under
 * /uploads with the uploader's user id in the name, so those are not shown.
 */
export function companyImageUrl(value: unknown): string | null {
  return typeof value === 'string' && /^\/api\/company\/images\/[a-f0-9]{24}\?v=\d+$/.test(value) ? value : null;
}
