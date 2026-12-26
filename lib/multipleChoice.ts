/**
 * Multiple choice (D-77): the company writes the questions and marks the
 * correct option. The mark is the whole key: no model writes or checks it.
 *
 * Questions and options are what students see; the key is stored apart and is
 * never sent to them. Pure: safe to import from a client component.
 */

import { z } from 'zod';

export const QUIZ_LIMITS = Object.freeze({ questions: 50, minOptions: 2, maxOptions: 8, promptChars: 2000, optionChars: 500 });

export const UNMARKED_QUESTION = 'Mark the correct option of every question.';

const questionSchema = z.object({
  prompt: z.string().trim().min(1, 'Every question needs its text.').max(QUIZ_LIMITS.promptChars, `A question is at most ${QUIZ_LIMITS.promptChars} characters.`),
  options: z.array(z.string().trim().min(1, 'Every option needs text.').max(QUIZ_LIMITS.optionChars, `An option is at most ${QUIZ_LIMITS.optionChars} characters.`))
    .min(QUIZ_LIMITS.minOptions, `Every question needs at least ${QUIZ_LIMITS.minOptions} options.`)
    .max(QUIZ_LIMITS.maxOptions, `A question has at most ${QUIZ_LIMITS.maxOptions} options.`),
  correct: z.number(UNMARKED_QUESTION).int(UNMARKED_QUESTION).min(0, UNMARKED_QUESTION),
}).strict()
  .refine((question) => question.correct < question.options.length, UNMARKED_QUESTION)
  .refine((question) => new Set(question.options).size === question.options.length, 'Two options of a question are the same.');

export const quizDraftSchema = z.array(questionSchema, 'Add at least one question.')
  .min(1, 'Add at least one question.')
  .max(QUIZ_LIMITS.questions, `A challenge has at most ${QUIZ_LIMITS.questions} questions.`);

export interface QuizQuestion {
  prompt: string;
  options: string[];
}

export function splitQuiz(draft: z.infer<typeof quizDraftSchema>): { quiz: QuizQuestion[]; key: number[] } {
  return {
    quiz: draft.map(({ prompt, options }) => ({ prompt, options })),
    key: draft.map((question) => question.correct),
  };
}

export type GradedAnswers =
  | { ok: true; answers: number[]; correct: number; total: number; score: number }
  | { ok: false; error: string };

export const ANSWER_EVERY_QUESTION = 'Choose one option for every question.';

/**
 * Compare a student's choices with the key. A key that does not fit the
 * questions throws: that challenge must not grade anyone.
 */
export function gradeAnswers(quiz: ReadonlyArray<{ options: ArrayLike<string> }>, key: ArrayLike<number> | null | undefined, answers: unknown): GradedAnswers {
  const marked = Array.from(key ?? []);
  if (quiz.length === 0 || marked.length !== quiz.length || marked.some((choice, index) => !(choice >= 0 && choice < quiz[index].options.length))) {
    throw new Error('The answer key does not fit the questions.');
  }
  if (!Array.isArray(answers) || answers.length !== quiz.length
    || !answers.every((choice, index) => Number.isInteger(choice) && choice >= 0 && choice < quiz[index].options.length)) {
    return { ok: false, error: ANSWER_EVERY_QUESTION };
  }
  const correct = marked.filter((choice, index) => answers[index] === choice).length;
  return { ok: true, answers: answers as number[], correct, total: quiz.length, score: correct / quiz.length };
}
