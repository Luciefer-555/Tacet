import mongoose, { Document, Model, Schema, Types } from 'mongoose';
import { SUBMISSION_LANGUAGE_VALUES } from '@/lib/challengeLanguages';

export interface ITestSession extends Document {
  problemId: Types.ObjectId;
  studentId: Types.ObjectId;
  startedAt: Date;
  timeLimitMinutes: number;
  draftCode?: string;
  draftLanguage?: string | null;
  draftStageIndex?: number;
  lastDraftSavedAt?: Date;
  submittedAt?: Date;
  status: 'active' | 'submitted' | 'expired';
  autoPromoted?: boolean;
  autoPromotedAt?: Date;
  submissionId?: Types.ObjectId | null;
  promotionClaimedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const TestSessionSchema = new Schema<ITestSession>(
  {
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    startedAt: { type: Date, required: true, default: Date.now },
    timeLimitMinutes: { type: Number, required: true },
    draftCode: { type: String, default: '' },
    draftStageIndex: { type: Number, default: 0 },
    draftLanguage: { type: String, enum: [...SUBMISSION_LANGUAGE_VALUES, null], default: null },
    lastDraftSavedAt: { type: Date },
    submittedAt: { type: Date },
    status: {
      type: String,
      enum: ['active', 'submitted', 'expired'],
      default: 'active',
      index: true,
    },
    autoPromoted: { type: Boolean, default: false },
    autoPromotedAt: { type: Date },
    submissionId: { type: Schema.Types.ObjectId, ref: 'Submission', default: null },
    // Set while one request auto-submits this session, so concurrent requests grade once.
    promotionClaimedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

TestSessionSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

export const TestSession: Model<ITestSession> =
  mongoose.models.TestSession || mongoose.model<ITestSession>('TestSession', TestSessionSchema);
export default TestSession;
