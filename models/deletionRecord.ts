import mongoose, { Schema, model } from 'mongoose';

/**
 * That a deletion happened, with nobody in it.
 *
 * The pilot has to be able to answer "how many students have asked for their
 * data back, and how many aged out" without keeping a record of which students
 * they were — a tally of deletions that named the deleted would defeat the
 * deletion. So this holds when, why, and how many documents went, and nothing
 * else: no student id, no email, no college.
 *
 * Append-only by habit, not by enforcement: nothing in the codebase updates or
 * deletes one, because there is nothing in one to correct.
 */
export interface IDeletionRecord {
  deletedAt: Date;
  reason: 'request' | 'retention';
  documentsDeleted: number;
}

const DeletionRecordSchema = new Schema<IDeletionRecord>(
  {
    deletedAt: { type: Date, default: Date.now, required: true },
    reason: { type: String, enum: ['request', 'retention'], required: true },
    documentsDeleted: { type: Number, required: true, min: 0 },
  },
  { versionKey: false }
);

DeletionRecordSchema.index({ deletedAt: -1 });
DeletionRecordSchema.index({ reason: 1 });

export default mongoose.models.DeletionRecord || model<IDeletionRecord>('DeletionRecord', DeletionRecordSchema);
