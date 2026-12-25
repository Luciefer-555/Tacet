/**
 * One student's explanation of their own submitted code, and the quiz built
 * from it, for one challenge.
 *
 * The round belongs to the code it was built from, by hash. When the code
 * changes, the round is replaced and kept in `previous`.
 *
 * `questions` holds the answer keys, `note` is written for the company, and
 * `previous` holds both, so all three are `select: false` (AGENTS rule 4). The
 * student route selects `questions` only to grade and to strip the keys.
 */

import mongoose, { Schema } from 'mongoose';

const ExplainAnswerSchema = new Schema(
  {
    questionId: { type: String, required: true },
    optionId: { type: String },
    // Free text, only on rounds from the quiz before D-69.
    answer: { type: String },
  },
  { _id: false },
);

const ExplainSessionSchema = new Schema(
  {
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    submissionId: { type: Schema.Types.ObjectId, ref: 'Submission', required: true },
    codeHash: { type: String, default: null },
    /** The student's own words, shown to the company as written. */
    explanation: { type: String, default: null },
    explainedAt: { type: Date, default: null },
    // Written by the server only, in the shape of QuizQuestion (lib/quiz/questions.ts).
    questions: { type: [Schema.Types.Mixed], default: [], select: false },
    answers: { type: [ExplainAnswerSchema], default: [] },
    answeredAt: { type: Date, default: null },
    // The rating, checks and flags, in the shape of StoredNote (lib/explainStore.ts).
    note: { type: Schema.Types.Mixed, default: null, select: false },
    previous: { type: [Schema.Types.Mixed], default: [], select: false },
    // The old quiz's number on rows from before D-69. Nothing writes or reads it.
    score: { type: Number, select: false },
  },
  { timestamps: true },
);

// One round per student per challenge. Each part is sent once, so this is also
// what stops a second attempt from a second request.
ExplainSessionSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const ExplainSession =
  mongoose.models.ExplainSession || mongoose.model('ExplainSession', ExplainSessionSchema);

export default ExplainSession;
