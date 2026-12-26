/**
 * The server side of the templates a student answers instead of running code
 * (D-77): what a create request must carry, how a sheet is marked, and what only
 * the owner may read back. The owner's edit path is lib/answerEditing.ts.
 */

import { tierOfPassRate } from '@/lib/correctnessTier';
import { gradeAnswers, quizDraftSchema, splitQuiz, type QuizQuestion } from '@/lib/multipleChoice';
import type { AnswerKind } from '@/lib/problemTemplates';
import { rubricSchema } from '@/lib/writtenAnswer';
import Problem from '@/models/problem';
import Submission from '@/models/submission';

export interface AnswerFields {
  quiz?: QuizQuestion[];
  quizKey?: number[];
  rubric?: string;
}

export type StoredQuiz = { quiz?: QuizQuestion[]; quizKey?: number[]; testsVersion?: number };

const ONE_ATTEMPT = 'This kind of challenge has one attempt and no timer. Use opening and closing times instead.';

/** The fields to store for a new answer-based challenge, or why it cannot be published. */
export function answerChallengeFields(
  kind: AnswerKind,
  body: { questions?: unknown; rubric?: unknown; timeLimit?: unknown; maxAttempts?: unknown },
): { ok: true; fields: AnswerFields } | { ok: false; error: string } {
  if ((body.timeLimit ?? null) !== null || ((body.maxAttempts ?? null) !== null && body.maxAttempts !== 1)) {
    return { ok: false, error: ONE_ATTEMPT };
  }
  if (kind === 'written') {
    const rubric = rubricSchema.safeParse(body.rubric);
    return rubric.success ? { ok: true, fields: { rubric: rubric.data } } : { ok: false, error: rubric.error.issues[0]?.message ?? 'Add a rubric.' };
  }
  const parsed = quizDraftSchema.safeParse(body.questions);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Add at least one question.' };
  const { quiz, key } = splitQuiz(parsed.data);
  return { ok: true, fields: { quiz, quizKey: key } };
}

/** The stored questions with their key. Only grading and the owner's own routes call this. */
function storedQuiz(problemId: unknown) {
  return Problem.findById(problemId).select('quiz testsVersion +quizKey').lean<StoredQuiz>();
}

/** Grade one answer sheet against the stored key, noting which version of the key it was. */
export async function gradeQuizSubmission(problemId: unknown, answers: unknown) {
  const stored = await storedQuiz(problemId);
  const graded = gradeAnswers(stored?.quiz ?? [], stored?.quizKey, answers);
  return { graded, version: stored?.testsVersion ?? 0 };
}

export const markOf = (score: number, version: number) => ({ correctnessScore: score, correctnessTier: tierOfPassRate(score), gradedTestsVersion: version });

/**
 * The owner may have changed the key while this sheet was being stored. If so,
 * mark it again against the key as it is now.
 */
export async function settleQuizMark(problemId: unknown, submissionId: unknown, answers: number[], version: number) {
  if (await Problem.exists({ _id: problemId, testsVersion: version })) return null;
  const again = await gradeQuizSubmission(problemId, answers);
  if (!again.graded.ok) return null;
  await Submission.updateOne({ _id: submissionId }, { $set: markOf(again.graded.score, again.version) });
  return again.graded;
}

/** The questions with the owner's marks. Call only after the caller's ownership is established. */
export async function ownerQuestions(problemId: unknown): Promise<Array<QuizQuestion & { correct: number }>> {
  const stored = await storedQuiz(problemId);
  return (stored?.quiz ?? []).map(({ prompt, options }, index) => ({ prompt, options, correct: stored?.quizKey?.[index] ?? -1 }));
}
