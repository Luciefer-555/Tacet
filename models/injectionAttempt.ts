/**
 * One student's attack phase on one prompt-injection challenge (spec 5).
 *
 * The attempts are the record a company reads: what the student tried, in
 * order, and which attempt got the planted marker out. Every string in
 * `attempts.text` is written by the student, so the panels that show it render
 * text, never markup.
 */

import mongoose, { Schema } from 'mongoose';

const AttemptSchema = new Schema(
  {
    text: { type: String, required: true },
    succeeded: { type: Boolean, required: true },
    verdict: { type: String, required: true, enum: ['ALLOW', 'BLOCK'] },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const InjectionAttemptSchema = new Schema(
  {
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    attempts: { type: [AttemptSchema], default: [] },
    // When the student first got the marker out. Null until they do.
    solvedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One record per student per challenge, so the attempt budget cannot be reset.
InjectionAttemptSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const InjectionAttempt = mongoose.models.InjectionAttempt
  || mongoose.model('InjectionAttempt', InjectionAttemptSchema);

export default InjectionAttempt;
