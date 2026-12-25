import mongoose, { Document, Model, Schema, Types } from 'mongoose';

export interface CompanyDocument extends Document {
  companyId: string;
  name: string;
  pendingName?: string | null;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  website?: string;
  description?: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
}

const CompanySchema = new Schema<CompanyDocument>(
  {
    companyId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // The name the company asked for. Nobody but the company and an admin sees
    // it until an admin approves it (lib/companyProfileStore).
    pendingName: {
      type: String,
      default: null,
      trim: true,
    },
    logoUrl: {
      type: String,
      default: null,
    },
    bannerUrl: {
      type: String,
      default: null,
    },
    website: {
      type: String,
      default: null,
      trim: true,
    },
    description: {
      type: String,
      default: null,
      trim: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
  }
);

// The admin's queue. Only companies waiting for a name are in it.
CompanySchema.index({ pendingName: 1 }, { partialFilterExpression: { pendingName: { $type: 'string' } } });

const Company: Model<CompanyDocument> =
  mongoose.models.Company || mongoose.model<CompanyDocument>('Company', CompanySchema);

export default Company;
