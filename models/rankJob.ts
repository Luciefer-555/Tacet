import mongoose, { Document, Model, Schema, Types } from 'mongoose';

export type RankJobStatus = 'running' | 'done' | 'failed';

export interface RankJobDocument extends Document {
  problemId: Types.ObjectId;
  requestedBy: Types.ObjectId;
  serviceJobId: string | null;
  status: RankJobStatus;
  // The best attempt each submission had when the job started; results apply only if unchanged.
  snapshot: Array<{ submissionId: Types.ObjectId; submittedAt: Date }>;
  rankedCount: number;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

const RankJobSchema = new Schema<RankJobDocument>({
  problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  serviceJobId: { type: String, default: null },
  status: { type: String, enum: ['running', 'done', 'failed'], default: 'running', required: true },
  snapshot: {
    type: [new Schema({ submissionId: { type: Schema.Types.ObjectId, required: true }, submittedAt: { type: Date, required: true } }, { _id: false })],
    default: [],
  },
  rankedCount: { type: Number, default: 0 },
  error: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
  finishedAt: { type: Date, default: null },
});

// At most one running job per problem; a second "Rank" click joins the running job.
RankJobSchema.index({ problemId: 1 }, { unique: true, partialFilterExpression: { status: 'running' } });
// Latest job for a problem (panel resumes polling on load).
RankJobSchema.index({ problemId: 1, createdAt: -1 });

const RankJob: Model<RankJobDocument> = mongoose.models.RankJob || mongoose.model<RankJobDocument>('RankJob', RankJobSchema);
export default RankJob;
