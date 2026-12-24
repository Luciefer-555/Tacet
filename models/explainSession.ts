/**
 * One student's explain-your-code round for one challenge (spec 3).
 *
 * The questions come from that student's own submitted program, so the round is
 * tied to a hash of that code. When the code changes, the round is replaced and
 * the answered one is kept in `previous`.
 *
 * `questions.expectedTerms` is grading material — the terms an answer is
 * checked against — so the questions array is `select: false` and the student
 * route selects it only to strip the terms out (AGENTS rule 4).
 */

import mongoose, { Schema } from 'mongoose';

const ExplainQuestionSchema = new Schema(
  {
    id: { type: String, required: true },
    prompt: { type: String, required: true },
    line: { type: Number, required: true },
    expectedTerms: { type: [[String]], default: [] },
  },
  { _id: false },
);

const ExplainAnswerSchema = new Schema(
  {
    questionId: { type: String, required: true },
    answer: { type: String, default: '' },
    score: { type: Number, default: 0 },
  },
  { _id: false },
);

/** A round about code the student has since replaced. Kept, never scored again. */
const PreviousRoundSchema = new Schema(
  {
    codeHash: { type: String, default: null },
    submissionId: { type: Schema.Types.ObjectId, ref: 'Submission' },
    questions: { type: [ExplainQuestionSchema], default: [] },
    answers: { type: [ExplainAnswerSchema], default: [] },
    score: { type: Number, default: null },
    answeredAt: { type: Date, default: null },
  },
  { _id: false },
);

const ExplainSessionSchema = new Schema(
  {
    codeHash: { type: String, default: null },
    // Holds grading terms, like `questions`.
    previous: { type: [PreviousRoundSchema], default: [], select: false },
    stageIndex: { type: Number, default: 0 },
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    submissionId: { type: Schema.Types.ObjectId, ref: 'Submission', required: true },
    questions: { type: [ExplainQuestionSchema], default: [], select: false },
    answers: { type: [ExplainAnswerSchema], default: [] },
    score: { type: Number, default: null },
    answeredAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One round per student per challenge. Answers are submitted once, so this is
// also what stops a second attempt from a second request.
ExplainSessionSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const ExplainSession =
  mongoose.models.ExplainSession || mongoose.model('ExplainSession', ExplainSessionSchema);

export default ExplainSession;
