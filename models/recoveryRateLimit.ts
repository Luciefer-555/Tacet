import mongoose, { Model, Schema } from 'mongoose';

interface RecoveryRateLimitDocument extends mongoose.Document<string> {
  _id: string;
  windowStartedAt: Date;
  attempts: number;
  blockedUntil: Date | null;
  expiresAt: Date;
}

const RecoveryRateLimitSchema = new Schema<RecoveryRateLimitDocument>(
  {
    _id: { type: String, required: true },
    windowStartedAt: { type: Date, required: true },
    attempts: { type: Number, required: true, default: 0 },
    blockedUntil: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false }
);

RecoveryRateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RecoveryRateLimit: Model<RecoveryRateLimitDocument> =
  mongoose.models.RecoveryRateLimit || mongoose.model<RecoveryRateLimitDocument>('RecoveryRateLimit', RecoveryRateLimitSchema);

export default RecoveryRateLimit;
