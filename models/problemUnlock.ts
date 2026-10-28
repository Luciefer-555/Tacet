import mongoose, { Document, Model, Schema, Types } from 'mongoose';

export interface ProblemUnlockDocument extends Document {
  userId: Types.ObjectId;
  problemId: Types.ObjectId;
  unlockedAt: Date;
  shareCode?: string;
}

const ProblemUnlockSchema = new Schema<ProblemUnlockDocument>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true },
  unlockedAt: { type: Date, default: Date.now },
  shareCode: { type: String, trim: true, uppercase: true },
});
ProblemUnlockSchema.index({ userId: 1, problemId: 1 }, { unique: true });

const ProblemUnlock: Model<ProblemUnlockDocument> = mongoose.models.ProblemUnlock || mongoose.model<ProblemUnlockDocument>('ProblemUnlock', ProblemUnlockSchema);
export default ProblemUnlock;
