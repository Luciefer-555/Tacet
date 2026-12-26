import { Types } from 'mongoose';
import Problem from '@/models/problem';
import DbProblem from '@/models/dbProblem';
import ProblemUnlock from '@/models/problemUnlock';
import { generateShareCode } from '@/lib/shareCode';
import { ANSWER_KINDS } from '@/lib/problemTemplates';

/**
 * Share codes for challenges a student opens at /challenge/<code>: mentor challenges
 * in any standard format, hiring-manager coding and answer-based challenges, and SQL/Mongo
 * challenges of either. A hiring manager's old open-ended problems are never shareable.
 *
 * A code is unique across both collections, so one code always names one challenge.
 */

type ShareModel = typeof Problem | typeof DbProblem;
/** The share fields of a stored challenge. */
export interface ShareDoc {
  _id: Types.ObjectId;
  shareCode?: string;
  shareExpiresAt?: Date | null;
  shareRevokedAt?: Date | null;
}
export interface ShareTarget { model: ShareModel; doc: ShareDoc & { save(): Promise<unknown> } }
export interface ShareInfo { shareCode: string; expiresAt: Date | null; revokedAt: Date | null; url: string }

const GENERATION_TRIES = 8;

/** The caller's own shareable challenge, or null (callers answer with a generic 404). */
export async function findOwnedShareTarget(id: string, session: { userId: string; role: string }): Promise<ShareTarget | null> {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(session.userId)) return null;
  const owner = { _id: id, postedBy: new Types.ObjectId(session.userId), postedByRole: session.role };
  const standard = await Problem.findOne(session.role === 'hiring_manager'
    ? { ...owner, $or: [{ problemFormat: 'coding' }, { templateKind: { $in: ANSWER_KINDS } }] }
    : owner);
  if (standard) return { model: Problem, doc: standard };
  const database = await DbProblem.findOne(owner);
  return database ? { model: DbProblem, doc: database } : null;
}

export function shareInfo(doc: ShareDoc): ShareInfo {
  return { shareCode: doc.shareCode ?? '', expiresAt: doc.shareExpiresAt ?? null, revokedAt: doc.shareRevokedAt ?? null, url: `/challenge/${doc.shareCode}` };
}

async function codeInUse(code: string): Promise<boolean> {
  const [coding, database] = await Promise.all([
    Problem.exists({ shareCode: code }),
    DbProblem.exists({ shareCode: code }),
  ]);
  return Boolean(coding || database);
}

/**
 * Give the challenge a fresh code. With onlyIfMissing, keep an existing live code
 * (lazy first share); otherwise replace it (regenerate). Returns the updated doc or null.
 */
async function assignNewCode(target: ShareTarget, onlyIfMissing: boolean): Promise<ShareDoc | null> {
  // Problem and DbProblem have the same share fields; narrow to one model type for the calls.
  const model = target.model as typeof Problem;
  const filter = onlyIfMissing
    ? { _id: target.doc._id, $or: [{ shareCode: { $exists: false } }, { shareCode: null }, { shareRevokedAt: { $ne: null } }] }
    : { _id: target.doc._id };
  for (let i = 0; i < GENERATION_TRIES; i++) {
    const code = generateShareCode();
    if (await codeInUse(code)) continue;
    try {
      const updated = await model.findOneAndUpdate(filter, { $set: { shareCode: code, shareRevokedAt: null } }, { new: true }).lean();
      if (updated) return updated;
      if (onlyIfMissing) return await model.findById(target.doc._id).lean();
      return null;
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
    }
  }
  return null;
}

/** The current code, creating one on first share. */
export async function ensureShareCode(target: ShareTarget): Promise<ShareDoc | null> {
  if (target.doc.shareCode) return target.doc;
  return assignNewCode(target, true);
}

export async function regenerateShareCode(target: ShareTarget): Promise<ShareDoc | null> {
  return assignNewCode(target, false);
}

/** Revoke the code and clear every student grant made through it. */
export async function revokeShareCode(target: ShareTarget): Promise<ShareDoc> {
  target.doc.shareRevokedAt = new Date();
  await target.doc.save();
  // Code-bound unlocks also stop a later regenerated code from reviving old grants.
  await ProblemUnlock.deleteMany({ problemId: target.doc._id });
  return target.doc;
}

export async function setShareExpiry(target: ShareTarget, expiresAt: Date | null): Promise<ShareDoc> {
  target.doc.shareExpiresAt = expiresAt;
  await target.doc.save();
  return target.doc;
}

/** Fields a student or owner may see for a database challenge opened by code (never the answer). */
const DB_CHALLENGE_FIELDS = 'title description difficulty dbType schemaDefinition status visibility postedBy postedByRole problemType companyId collegeId collegeIds shareCode shareRevokedAt shareExpiresAt opensAt closesAt';

/** An open SQL/Mongo challenge of a mentor or a company by its share code, or null. */
export async function findDbChallengeByCode(code: string) {
  return DbProblem.findOne({ shareCode: code, postedByRole: { $in: ['mentor', 'hiring_manager'] }, status: 'open' }).select(DB_CHALLENGE_FIELDS).lean();
}
