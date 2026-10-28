import mongoose, { Document, Model, Schema } from 'mongoose';

export interface NoteDocument extends Document {
  userId: string;
  title: string;
  content: string;
  contentFormat?: 'text' | 'html';
  createdAt: Date;
  updatedAt: Date;
}

const NoteSchema = new Schema<NoteDocument>(
  {
    userId: { type: String, required: true },
    title: { type: String, required: true, maxlength: 120 },
    content: { type: String, maxlength: 50_000, default: '' },
    contentFormat: { type: String, enum: ['text', 'html'], default: 'text' },
  },
  { timestamps: true }
);

NoteSchema.index({ userId: 1, updatedAt: -1 });

const Note: Model<NoteDocument> = mongoose.models.Note || mongoose.model<NoteDocument>('Note', NoteSchema);

export default Note;
