/**
 * One student's integrity signals for one challenge: how often they pasted,
 * how often they left the page, and when. Never what they pasted.
 *
 * Kept out of the submission document on purpose. Grading and ranking read
 * submissions, and these signals must never reach either.
 */

import mongoose, { Schema } from 'mongoose';

import { INTEGRITY_EVENTS } from '@/lib/integritySignals';

const IntegrityEventSchema = new Schema(
  {
    type: { type: String, enum: [...INTEGRITY_EVENTS], required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const IntegrityLogSchema = new Schema(
  {
    // A coding or a database challenge: ids are unique across both collections.
    problemId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pasteCount: { type: Number, default: 0 },
    largePasteCount: { type: Number, default: 0 },
    focusLossCount: { type: Number, default: 0 },
    lastEventAt: { type: Date, default: null },
    events: { type: [IntegrityEventSchema], default: [] },
  },
  { timestamps: true },
);

IntegrityLogSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const IntegrityLog = mongoose.models.IntegrityLog || mongoose.model('IntegrityLog', IntegrityLogSchema);

export default IntegrityLog;
