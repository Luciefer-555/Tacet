import { Types } from 'mongoose';
import { z } from 'zod';
import { SUBMISSION_LANGUAGES } from '@/lib/challengeLanguages';

/** Message for a missing or malformed problemId on the timed-test routes. */
export const INVALID_PROBLEM_ID = 'A valid problemId is required.';

const objectId = z.string().refine((value) => Types.ObjectId.isValid(value) && /^[0-9a-f]{24}$/i.test(value), INVALID_PROBLEM_ID);

/** Body of POST /api/test-sessions/start. Rejects operator objects such as {"$ne": null}. */
export const startSessionSchema = z.object({ problemId: objectId });

/** Body of PATCH /api/test-sessions/draft (64 KB draft, the same cap as submitted code). */
export const saveDraftSchema = z.object({
  stageIndex: z.number().int().min(0).max(9).default(0),
  problemId: objectId,
  draftCode: z.string().max(64 * 1024).optional(),
  language: z.enum(SUBMISSION_LANGUAGES).optional(),
});
