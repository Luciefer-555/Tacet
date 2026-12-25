// `model` comes from the default export: see the note in models/dbProblem.ts.
import mongoose, { Schema } from 'mongoose';

export interface IDbSubmission {
  _id: mongoose.Types.ObjectId;
  problemId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  dbType: 'sql' | 'mongodb';
  query: string;
  actualResult: any;
  passed: boolean;
  error?: string | null;
  status: 'submitted' | 'scored' | 'failed_gate';
  submittedAt: Date;
  /** Until the challenge's owner sets it, a company sees the query and not the student (lib/blindReview). */
  shortlistedAt?: Date | null;
  shortlistedBy?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const DbSubmissionSchema = new Schema<IDbSubmission>(
  {
    problemId: {
      type: Schema.Types.ObjectId,
      ref: 'DbProblem',
      required: true,
      index: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    dbType: {
      type: String,
      enum: ['sql', 'mongodb'],
      required: true,
    },
    query: {
      type: String,
      required: true,
    },
    actualResult: {
      type: Schema.Types.Mixed,
      default: null,
    },
    passed: {
      type: Boolean,
      required: true,
      default: false,
    },
    error: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ['submitted', 'scored', 'failed_gate'],
      default: 'submitted',
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
    shortlistedAt: {
      type: Date,
      default: null,
    },
    shortlistedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

DbSubmissionSchema.index({ problemId: 1, studentId: 1 }, { unique: true });
// The order of the owner's ranked list (lib/dbReviewSubmissions).
DbSubmissionSchema.index({ problemId: 1, passed: -1, submittedAt: 1, _id: 1 });

export default mongoose.models.DbSubmission || mongoose.model<IDbSubmission>('DbSubmission', DbSubmissionSchema);
