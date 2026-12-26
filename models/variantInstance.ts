/**
 * One student's seeded variant of one challenge (spec 1).
 *
 * Stored rather than recomputed so a student reopening the challenge sees the
 * same numbers and is graded against the same expectations, and so the
 * reference solution is executed once per student instead of once per request.
 *
 * `testCases` is `select: false`: it holds the expected outputs of hidden
 * cases, which is answer-key material (AGENTS rule 4). Only grading paths ask
 * for it.
 */

import mongoose, { Schema } from 'mongoose';
import { testCaseText } from '@/models/testCaseText';

const VariantCaseSchema = new Schema(
  {
    input: testCaseText('input'),
    expectedOutput: testCaseText('expectedOutput'),
    hidden: { type: Boolean, default: false },
  },
  { _id: false },
);

const VariantInstanceSchema = new Schema(
  {
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    seed: { type: String, required: true },
    slotValues: { type: Schema.Types.Mixed, default: {} },
    description: { type: String, required: true },
    testCases: { type: [VariantCaseSchema], default: [], select: false },
  },
  { timestamps: true },
);

// One variant per student per challenge: the uniqueness that makes the stored
// expectations stable under concurrent requests.
VariantInstanceSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const VariantInstance =
  mongoose.models.VariantInstance || mongoose.model('VariantInstance', VariantInstanceSchema);

export default VariantInstance;

// A separate collection preserves the existing legacy unique index unchanged.
const StageVariantSchema = VariantInstanceSchema.clone();
StageVariantSchema.add({ stageIndex: { type: Number, required: true } });
StageVariantSchema.clearIndexes();
StageVariantSchema.index({ problemId: 1, studentId: 1, stageIndex: 1 }, { unique: true });
export const StageVariantInstance = mongoose.models.StageVariantInstance || mongoose.model('StageVariantInstance', StageVariantSchema);
