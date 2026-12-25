import { Types } from 'mongoose';

import Company from '@/models/company';
import CompanyImage, { type CompanyImageRecord } from '@/models/companyImage';
import { companyImageUrl, type CompanyImageType } from '@/lib/companyImages';

export interface CompanyProfile {
  name: string;
  description: string | null;
  website: string | null;
  logoUrl: string | null;
  bannerUrl: string | null;
}

export interface CompanyPicture {
  contentType: CompanyImageType;
  bytes: Buffer;
}

export interface CompanyProfileChange {
  name: string;
  description: string | null;
  website: string | null;
  logo?: CompanyPicture;
  banner?: CompanyPicture;
  removeLogo?: boolean;
  removeBanner?: boolean;
}

interface StoredProfile {
  name: string;
  description?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  bannerUrl?: string | null;
}

function toProfile(company: StoredProfile): CompanyProfile {
  return {
    name: company.name,
    description: company.description ?? null,
    website: company.website ?? null,
    logoUrl: companyImageUrl(company.logoUrl),
    bannerUrl: companyImageUrl(company.bannerUrl),
  };
}

const PROFILE_FIELDS = 'name description website logoUrl bannerUrl';

export async function loadCompanyProfile(companyId: string): Promise<CompanyProfile | null> {
  const company = await Company.findOne({ companyId }).select(PROFILE_FIELDS).lean();
  return company ? toProfile(company) : null;
}

/** Keep one picture per company and kind, and return its address. The address changes with the picture. */
async function storePicture(companyId: string, kind: CompanyImageRecord['kind'], picture: CompanyPicture): Promise<string> {
  const updatedAt = new Date();
  const stored = await CompanyImage.findOneAndUpdate(
    { companyId, kind },
    { $set: { contentType: picture.contentType, bytes: picture.bytes, updatedAt } },
    { upsert: true, new: true },
  ).select('_id').lean();
  return `/api/company/images/${stored._id}?v=${updatedAt.getTime()}`;
}

/** Save this company's own profile. A picture that is neither sent nor removed stays as it is. */
export async function saveCompanyProfile(companyId: string, userId: string, change: CompanyProfileChange): Promise<CompanyProfile> {
  const set: Record<string, unknown> = { name: change.name, description: change.description, website: change.website };
  const removed: CompanyImageRecord['kind'][] = [];
  if (change.logo) set.logoUrl = await storePicture(companyId, 'logo', change.logo);
  else if (change.removeLogo) { set.logoUrl = null; removed.push('logo'); }
  if (change.banner) set.bannerUrl = await storePicture(companyId, 'banner', change.banner);
  else if (change.removeBanner) { set.bannerUrl = null; removed.push('banner'); }

  const company = await Company.findOneAndUpdate(
    { companyId },
    { $set: set, $setOnInsert: { createdBy: new Types.ObjectId(userId), createdAt: new Date() } },
    { upsert: true, new: true },
  ).select(PROFILE_FIELDS).lean();
  if (removed.length > 0) await CompanyImage.deleteMany({ companyId, kind: { $in: removed } });
  return toProfile(company);
}

export async function loadCompanyImage(id: string): Promise<CompanyPicture | null> {
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const image = await CompanyImage.findById(id).select('contentType bytes');
  return image ? { contentType: image.contentType, bytes: image.bytes } : null;
}

export interface CompanyBrand {
  companyName: string;
  companyLogoUrl: string | null;
}

/** The brand on one challenge. A mentor's challenge has none. */
export function brandOf(brands: Map<string, CompanyBrand>, companyId: string | null | undefined): CompanyBrand | { companyName: null; companyLogoUrl: null } {
  return (companyId ? brands.get(companyId) : undefined) ?? { companyName: null, companyLogoUrl: null };
}

/** What a student sees of each company: its name and its logo, and nothing else. One query for any number. */
export async function companyBrands(companyIds: Array<string | null | undefined>): Promise<Map<string, CompanyBrand>> {
  const ids = [...new Set(companyIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const companies = await Company.find({ companyId: { $in: ids } }).select('companyId name logoUrl').lean();
  return new Map(companies.map((company) => [
    company.companyId,
    { companyName: company.name, companyLogoUrl: companyImageUrl(company.logoUrl) },
  ]));
}
