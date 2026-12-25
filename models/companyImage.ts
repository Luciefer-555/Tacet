import mongoose, { Model, Schema } from 'mongoose';

/** A company's logo or banner. Kept apart from the company so that lists never load the bytes. */
export interface CompanyImageRecord {
  companyId: string;
  kind: 'logo' | 'banner';
  contentType: 'image/png' | 'image/jpeg';
  bytes: Buffer;
  updatedAt: Date;
}

const CompanyImageSchema = new Schema<CompanyImageRecord>({
  companyId: { type: String, required: true },
  kind: { type: String, enum: ['logo', 'banner'], required: true },
  contentType: { type: String, enum: ['image/png', 'image/jpeg'], required: true },
  bytes: { type: Buffer, required: true },
  updatedAt: { type: Date, required: true },
});

CompanyImageSchema.index({ companyId: 1, kind: 1 }, { unique: true });

const CompanyImage: Model<CompanyImageRecord> =
  mongoose.models.CompanyImage || mongoose.model<CompanyImageRecord>('CompanyImage', CompanyImageSchema);

export default CompanyImage;
