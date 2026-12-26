/**
 * The limits of a written-answer challenge (D-77). Nothing here grades: a
 * written answer has no correct answer, only the company's own review.
 * Pure: safe to import from a client component.
 */

import { z } from 'zod';

export const WRITTEN_LIMITS = { answerChars: 20_000, rubricChars: 4_000 } as const;

export const writtenAnswerSchema = z.string().trim()
  .min(1, 'Write your answer first.')
  .max(WRITTEN_LIMITS.answerChars, `Your answer can be at most ${WRITTEN_LIMITS.answerChars.toLocaleString('en-IN')} characters.`);

export const rubricSchema = z.string({ message: 'Add the rubric you will review answers against.' }).trim()
  .min(1, 'Add the rubric you will review answers against.')
  .max(WRITTEN_LIMITS.rubricChars, `The rubric can be at most ${WRITTEN_LIMITS.rubricChars.toLocaleString('en-IN')} characters.`);
