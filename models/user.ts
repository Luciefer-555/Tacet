import mongoose, { Document, Model, Schema, Types } from 'mongoose';

export interface UserDocument extends Document {
  username: string;
  profileId: string;
  collegeId: string;
  collegeName: string;
  companyId?: string;
  email: string;
  phone: string;
  skills: string[];
  role: string;
  joinedAt: Date;
  branch?: string;
  year?: string;
  avatarUrl?: string;
  passwordHash?: string;
  passwordResetToken?: string | null;
  passwordResetExpires?: Date | null;
  credentialRecoveryCode?: string | null;
  credentialRecoveryExpires?: Date | null;
  emailVerified?: boolean;
  mentorApprovalStatus?: 'pending' | 'approved' | 'rejected';
  companyApprovalStatus?: 'pending' | 'approved' | 'rejected';
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  /** Why an admin rejected (or paused) this mentor or company. Emailed to them; cleared on approval. */
  approvalReason?: string;
  emailVerificationTokenIssuedAt?: Date | null;
  /** sha256 of the emailed link's token. The token itself is never stored. */
  emailVerificationTokenHash?: string;
  emailVerificationTokenExpires?: Date;
  loggedOutAt?: Date | null;
  /**
   * When this account's holder confirmed they are over the minimum age. The
   * date of birth that answered the question is not kept: see lib/ageGate.
   */
  adultVerifiedAt?: Date | null;
  /**
   * The answer to the Pac-Man consent screen. Kept on the user document so a
   * deletion that removes the user removes it too.
   */
  pacmanConsent?: {
    version: number;
    at: string;
    model_processing: boolean;
    voice_processing: boolean;
    recording: boolean;
  } | null;
  portfolio?: {
    enabled: boolean;
    headline: string;
    includedSubmissionIds: Types.ObjectId[];
  };
  skillProfile?: {
    public: boolean;
    hiddenAxes: string[];
  };
}

/**
 * Portfolio opt-in. Off, empty and headline-less until the student themselves
 * changes it: a solution is in the export only because its id is listed here.
 * See lib/portfolio.ts.
 */
/**
 * The skill profile's visibility (spec 7). Private until the student says
 * otherwise, and the axes they hide are hidden from everyone but them. The
 * profile itself is computed from graded work on every read; nothing about a
 * student's ability is stored here, only their choice about who sees it.
 */
const SkillProfileSchema = new Schema(
  {
    public: { type: Boolean, default: false },
    hiddenAxes: { type: [String], default: [] },
  },
  { _id: false }
);

const PortfolioSchema = new Schema(
  {
    enabled: { type: Boolean, default: false },
    headline: { type: String, default: '', maxlength: 160 },
    includedSubmissionIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Submission' }], default: [] },
  },
  { _id: false }
);

const UserSchema = new Schema<UserDocument>(
  {
    username: { type: String, required: true, trim: true },
    profileId: { type: String, required: true, unique: true },
    collegeId: {
      type: String,
      required: function (this: any): boolean {
        return this.role === 'student' || this.role === 'mentor';
      },
      index: true,
    },
    companyId: {
      type: String,
      required: function (this: any): boolean {
        return this.role === 'hiring_manager';
      },
    },
    collegeName: {
      type: String,
      required: function (this: any): boolean {
        return this.role === 'student' || this.role === 'mentor';
      },
    },
    email: { type: String, required: true, unique: true },
    phone: { type: String, required: true, unique: true },
    skills: { type: [String], default: [] },
    branch: { type: String, default: '' },
    year: { type: String, default: '' },
    avatarUrl: { type: String, default: '' },
    role: { type: String, default: 'student', enum: ['student', 'mentor', 'admin', 'hiring_manager'] },
    joinedAt: { type: Date, default: Date.now },
    passwordHash: { type: String },
    passwordResetToken: { type: String, default: null },
    passwordResetExpires: { type: Date, default: null },
    credentialRecoveryCode: { type: String, default: null },
    credentialRecoveryExpires: { type: Date, default: null },
    emailVerified: {
      type: Boolean,
    },
    mentorApprovalStatus: { type: String, enum: ['pending', 'approved', 'rejected'] },
    // A company must be approved before it can post a challenge or see any
    // submission. Absent means pending (lib/companyApproval): default deny.
    companyApprovalStatus: { type: String, enum: ['pending', 'approved', 'rejected'] },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    approvalReason: { type: String, maxlength: 500 },
    emailVerificationTokenIssuedAt: {
      type: Date,
      default: null,
    },
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationTokenExpires: { type: Date, select: false },
    adultVerifiedAt: {
      type: Date,
      default: null,
    },
    // Three booleans and the version of the screen they answered.
    // `lib/pacman/consent.ts` drops anything else a client sends, so this can
    // never hold free text from a candidate.
    pacmanConsent: {
      type: new mongoose.Schema({
        version: { type: Number, required: true },
        at: { type: String, required: true },
        model_processing: { type: Boolean, default: false },
        voice_processing: { type: Boolean, default: false },
        recording: { type: Boolean, default: false },
      }, { _id: false }),
      default: null,
    },
    loggedOutAt: {
      type: Date,
      default: null,
    },
    portfolio: {
      type: PortfolioSchema,
      default: () => ({ enabled: false, headline: '', includedSubmissionIds: [] }),
    },
    skillProfile: {
      type: SkillProfileSchema,
      default: () => ({ public: false, hiddenAxes: [] }),
    },
  },
  {
    timestamps: false,
  }
);

UserSchema.index({ collegeId: 1, profileId: 1 });
UserSchema.index({ emailVerificationTokenHash: 1 }, { sparse: true });

export const User: Model<UserDocument> = mongoose.models.User || mongoose.model<UserDocument>('User', UserSchema);

export default User;
