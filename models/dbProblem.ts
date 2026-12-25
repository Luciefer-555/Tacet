// Named `model`/`models` imports from mongoose are a CommonJS interop hole: they
// throw "does not provide an export named 'models'" when a unit test imports this
// file as ESM. Reach through the default export, as models/problem.ts does.
import mongoose, { Schema } from 'mongoose';

export interface IDbProblem {
  _id: mongoose.Types.ObjectId;
  title: string;
  description: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  dbType: 'sql' | 'mongodb';
  schemaDefinition: string; // SQL DDL+INSERTs or MongoDB JSON documents
  referenceQuery: string;
  expectedResult: any;
  resultComparisonMode: 'ordered' | 'unordered';
  status: 'open' | 'closed';
  postedBy: mongoose.Types.ObjectId;
  postedByRole: 'hiring_manager' | 'mentor' | 'admin';
  /**
   * 'open' is public practice: any verified student may use it (item 9b).
   * 'restricted' is the original behaviour — college targeting for a company
   * problem, a share code for a mentor's challenge. Default, so no stored
   * problem becomes more visible than it was.
   */
  visibility?: 'open' | 'restricted';
  // Provenance, same fields and meaning as on Problem. `sourceUrl` is also the
  // seeder's idempotency key, so re-running it updates rather than duplicates.
  sourceUrl?: string | null;
  sourceLicence?: string | null;
  sourceFetchedAt?: Date | null;
  sourceCompany?: string | null;
  problemType: 'company' | 'mentor_challenge';
  companyId?: string;
  collegeIds?: string[];
  collegeId?: string;
  // Mentor SQL/Mongo challenges open from a share code (lib/challengeSharing.ts).
  shareCode?: string;
  shareExpiresAt?: Date | null;
  shareRevokedAt?: Date | null;
  opensAt?: Date | null;
  closesAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const DbProblemSchema = new Schema<IDbProblem>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
    },
    difficulty: {
      type: String,
      enum: ['Easy', 'Medium', 'Hard'],
      default: 'Medium',
    },
    dbType: {
      type: String,
      enum: ['sql', 'mongodb'],
      required: true,
    },
    schemaDefinition: {
      type: String,
      required: true,
    },
    referenceQuery: {
      type: String,
      required: true,
      select: false, // Hidden from students by default
    },
    expectedResult: {
      type: Schema.Types.Mixed,
      default: null,
      select: false,
    },
    resultComparisonMode: {
      type: String,
      enum: ['ordered', 'unordered'],
      default: 'unordered',
    },
    status: {
      type: String,
      enum: ['open', 'closed'],
      default: 'open',
    },
    postedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    postedByRole: {
      type: String,
      // 'admin' is the system owner, which is what the seeder posts open
      // practice problems as. Students and mentors cannot reach that path.
      enum: ['hiring_manager', 'mentor', 'admin'],
      default: 'hiring_manager',
    },
    visibility: {
      type: String,
      enum: ['open', 'restricted'],
      default: 'restricted',
      index: true,
    },
    sourceUrl: { type: String, trim: true, default: null },
    sourceLicence: { type: String, trim: true, default: null },
    sourceFetchedAt: { type: Date, default: null },
    sourceCompany: { type: String, trim: true, default: null },
    problemType: {
      type: String,
      enum: ['company', 'mentor_challenge'],
      default: 'company',
      index: true,
    },
    companyId: {
      type: String,
      default: null,
      index: true,
    },
    collegeIds: {
      type: [String],
      default: undefined,
    },
    collegeId: {
      type: String,
      default: null,
    },
    shareCode: { type: String, trim: true, uppercase: true },
    shareExpiresAt: { type: Date, default: null },
    shareRevokedAt: { type: Date, default: null },
    opensAt: { type: Date, default: null },
    closesAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);
DbProblemSchema.index({ shareCode: 1 }, { unique: true, sparse: true });
// The owner's list (lib/challengeList): a company's challenges, and a mentor's.
DbProblemSchema.index({ companyId: 1, createdAt: -1 });
DbProblemSchema.index({ postedBy: 1, createdAt: -1 });

export default mongoose.models.DbProblem || mongoose.model<IDbProblem>('DbProblem', DbProblemSchema);
