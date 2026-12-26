/** The owner's edit of an answer-based challenge (D-77). A changed key re-marks every sheet already in. */

import { z } from 'zod';
import { Types } from 'mongoose';

import type { AccessUser } from '@/lib/access';
import { markOf, type StoredQuiz } from '@/lib/answerChallenge';
import { challengeEditSchema } from '@/lib/challengeEditing';
import { SCHEDULE_ORDER_ERROR, scheduleOutOfOrder } from '@/lib/challengeSchedule';
import { recordGrades } from '@/lib/gradingAudit';
import { gradeAnswers, quizDraftSchema, splitQuiz, type QuizQuestion } from '@/lib/multipleChoice';
import { ANSWER_KINDS, type AnswerKind } from '@/lib/problemTemplates';
import { ownedProblemFilter } from '@/lib/scope';
import { rubricSchema } from '@/lib/writtenAnswer';
import Problem from '@/models/problem';
import Submission from '@/models/submission';

type Owner = Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>;

const SHAPE_LOCKED = 'Students have submitted, so the number of questions and options cannot change.';

interface OwnedAnswerChallenge extends StoredQuiz {
  _id: Types.ObjectId;
  templateKind: AnswerKind;
  rubric?: string;
  opensAt?: Date | null;
  closesAt?: Date | null;
}

/** An answer-based challenge this reviewer owns (lib/scope), or null. */
export async function findOwnedAnswerChallenge(user: Owner, problemId: string) {
  const owned = ownedProblemFilter(user);
  if (!owned || !Types.ObjectId.isValid(problemId)) return null;
  return Problem.findOne({ _id: problemId, templateKind: { $in: ANSWER_KINDS }, ...owned })
    .select('_id templateKind quiz rubric testsVersion opensAt closesAt +quizKey')
    .lean<OwnedAnswerChallenge>();
}

const answerEditSchema = z.object({
  title: challengeEditSchema.shape.title,
  description: challengeEditSchema.shape.description,
  opensAt: challengeEditSchema.shape.opensAt,
  closesAt: challengeEditSchema.shape.closesAt,
  questions: quizDraftSchema.optional(),
  rubric: rubricSchema.optional(),
}).strict().refine((edit) => Object.keys(edit).length > 0, 'Nothing to change.');

const refusal = (status: number, error: string) => ({ status, body: { success: false, error } });

const sameShape = (before: QuizQuestion[], after: QuizQuestion[]) =>
  before.length === after.length && before.every((question, index) => question.options.length === after[index].options.length);

/** Apply an owner's edit. A changed key re-marks every sheet, by comparison, and each new mark is recorded. */
export async function editAnswerChallenge(problem: OwnedAnswerChallenge, payload: unknown, actor: { userId: string; role: string }) {
  const parsed = answerEditSchema.safeParse(payload);
  if (!parsed.success) return refusal(400, parsed.error.issues[0]?.message ?? 'Invalid edit.');
  const { questions, rubric, opensAt, closesAt, ...text } = parsed.data;
  if (questions && problem.templateKind !== 'multiple_choice') return refusal(400, 'Only a multiple-choice challenge has questions.');
  if (rubric !== undefined && problem.templateKind !== 'written') return refusal(400, 'Only a written-answer challenge has a rubric.');

  if (scheduleOutOfOrder(opensAt !== undefined ? opensAt : problem.opensAt, closesAt !== undefined ? closesAt : problem.closesAt)) {
    return refusal(400, SCHEDULE_ORDER_ERROR);
  }
  const set: Record<string, unknown> = { ...text, ...(rubric !== undefined ? { rubric } : {}) };
  if (opensAt !== undefined) set.opensAt = opensAt === null ? null : new Date(opensAt);
  if (closesAt !== undefined) set.closesAt = closesAt === null ? null : new Date(closesAt);

  let keyChanged = false;
  if (questions) {
    const { quiz, key } = splitQuiz(questions);
    if (!sameShape(problem.quiz ?? [], quiz) && await Submission.exists({ problemId: problem._id })) return refusal(409, SHAPE_LOCKED);
    set.quiz = quiz;
    set.quizKey = key;
    keyChanged = JSON.stringify(key) !== JSON.stringify(Array.from(problem.quizKey ?? []));
  }

  const updated = await Problem.findOneAndUpdate(
    { _id: problem._id },
    { $set: set, ...(keyChanged ? { $inc: { testsVersion: 1 } } : {}) },
    { new: true },
  ).select('title quiz testsVersion +quizKey').lean<StoredQuiz & { title: string }>();
  if (!updated) return refusal(404, 'Problem not found.');
  // A note was written against the old rubric, so it no longer says anything.
  if (rubric !== undefined && rubric !== problem.rubric) {
    await Submission.updateMany({ problemId: problem._id }, { $unset: { advisoryNote: '' } });
  }

  const remarked = keyChanged ? await remarkAll(problem._id, updated, actor) : 0;
  return { status: 200, body: { success: true, problem: { _id: String(problem._id), title: updated.title }, testsChanged: false, staleSubmissions: 0, remarked } };
}

/** Comparing choices is cheap, so every sheet is re-marked in the same request. */
async function remarkAll(problemId: Types.ObjectId, current: StoredQuiz, actor: { userId: string; role: string }): Promise<number> {
  const rows = await Submission.find({ problemId }).select('_id studentId answers').lean<Array<{ _id: Types.ObjectId; studentId: Types.ObjectId; answers?: number[] }>>();
  const version = current.testsVersion ?? 0;
  const marked = rows.flatMap((row) => {
    const graded = gradeAnswers(current.quiz ?? [], current.quizKey, row.answers);
    return graded.ok ? [{ row, graded }] : [];
  });
  if (marked.length === 0) return 0;
  await Submission.bulkWrite(marked.map(({ row, graded }) => ({ updateOne: { filter: { _id: row._id }, update: { $set: markOf(graded.score, version) } } })));
  await recordGrades(marked.map(({ row, graded }) => ({
    submissionId: row._id, submissionKind: 'multiple_choice' as const, problemId, studentId: row.studentId,
    trigger: 'mentor_regrade' as const, triggeredBy: actor.userId, triggeredByRole: actor.role, attemptNo: 1, testsVersion: version,
    passedCases: graded.correct, totalCases: graded.total, passRate: graded.score,
  })));
  return marked.length;
}
