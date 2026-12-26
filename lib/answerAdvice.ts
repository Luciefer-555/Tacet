/**
 * The advisory note on a written answer (D-77): the panel's reading of one
 * answer against the company's own rubric, asked for by the owner. It is stored
 * apart from every field that orders submissions and is never shown to students.
 */

import { z } from 'zod';
import { Types } from 'mongoose';

import type { AccessUser } from '@/lib/access';
import { rankingServiceHeaders } from '@/lib/rankingService';
import { ownedProblemFilter } from '@/lib/scope';
import Problem from '@/models/problem';
import Submission from '@/models/submission';

const ADVICE_TIMEOUT_MS = 60_000;
const NOTE_MAX_CHARS = 1500;

const replySchema = z.object({ note: z.string().nullable(), injectionReason: z.string().nullable() });

export interface AdvisoryNote {
  text: string | null;
  injectionFlagged: boolean;
  createdAt: Date;
}

type Owner = Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>;

const refusal = (status: number, error: string, code?: string) => ({ status, body: { success: false as const, error, ...(code ? { code } : {}) } });

export async function adviseWrittenAnswer(user: Owner, problemId: string, submissionId: string) {
  const owned = ownedProblemFilter(user);
  const valid = Types.ObjectId.isValid(problemId) && Types.ObjectId.isValid(submissionId);
  const problem = owned && valid
    ? await Problem.findOne({ _id: problemId, templateKind: 'written', ...owned }).select('_id description rubric').lean<{ _id: Types.ObjectId; description?: string; rubric?: string }>()
    : null;
  const row = problem
    ? await Submission.findOne({ _id: submissionId, problemId: problem._id }).select('_id content').lean<{ _id: Types.ObjectId; content?: string }>()
    : null;
  if (!problem || !row?.content) return refusal(404, 'Submission not found.');

  let reply: z.infer<typeof replySchema>;
  try {
    const response = await fetch(`${process.env.RANKING_SERVICE_URL ?? 'http://localhost:8001'}/advise-answer`, {
      method: 'POST',
      headers: rankingServiceHeaders('application/json'),
      body: JSON.stringify({ question: problem.description, rubric: problem.rubric, answer: row.content }),
      signal: AbortSignal.timeout(ADVICE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    reply = replySchema.parse(await response.json());
  } catch (error) {
    console.error('[written] the advisory note could not be written:', error instanceof Error ? error.name : 'unknown error');
    return refusal(503, 'The advisory note is unavailable right now. Nothing was changed. Try again later.', 'ADVICE_UNAVAILABLE');
  }

  const advisoryNote: AdvisoryNote = {
    text: reply.note?.slice(0, NOTE_MAX_CHARS) ?? null,
    injectionFlagged: Boolean(reply.injectionReason),
    createdAt: new Date(),
  };
  await Submission.updateOne({ _id: row._id }, { $set: { advisoryNote } });
  return { status: 200, body: { success: true as const, advisoryNote } };
}
