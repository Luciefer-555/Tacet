import { Types } from 'mongoose';

import Submission from '@/models/submission';
import type { AccessUser } from '@/lib/access';
import { findOwnedProblem } from '@/lib/reviewSubmissions';
import { ANSWER_URL_PREFIX, NAMES_A_STUDENT } from '@/lib/uploadSecurity';

/**
 * The stored name of an uploaded answer this person may open, or null: the
 * student who sent it, or the owner of the challenge. A reviewer asks by
 * submission id, because older files are named after the student. For the same
 * reason a company cannot ask by such a name: a guess would tell it who wrote
 * the answer.
 */
export async function openableAnswerFile(
  viewer: Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>,
  by: { submissionId: string } | { name: string },
): Promise<string | null> {
  if ('submissionId' in by && !Types.ObjectId.isValid(by.submissionId)) return null;
  const submission = await Submission.findOne('name' in by ? { fileUrl: ANSWER_URL_PREFIX + by.name } : { _id: by.submissionId })
    .select('studentId problemId fileUrl').lean() as unknown as { studentId: unknown; problemId: unknown; fileUrl?: string | null } | null;
  if (!submission?.fileUrl?.startsWith(ANSWER_URL_PREFIX)) return null;

  const name = submission.fileUrl.slice(ANSWER_URL_PREFIX.length);
  if (String(submission.studentId) === viewer.userId.toString()) return name;
  if ('name' in by && viewer.role === 'hiring_manager' && NAMES_A_STUDENT.test(name)) return null;
  return await findOwnedProblem(viewer, String(submission.problemId)) ? name : null;
}
