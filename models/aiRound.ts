/**
 * One student's AI-assisted round for one challenge (spec 4).
 *
 * `stage` is the server's copy and the only one that counts: the assistant
 * route reads it from here, never from the request, and it only ever moves
 * forward. Once it reaches 3 the assistant is closed for this student on this
 * challenge.
 *
 * `prompts` is the full log a company is shown: who asked, in which stage,
 * what they asked, what came back, and when. It is not `select: false` —
 * showing it is the point of the feature — but the route that returns it to a
 * reviewer is owner-scoped, and every student-controlled string in it is
 * rendered as text, never as markup.
 */

import mongoose, { Schema } from 'mongoose';

import { AI_EXCHANGE_OUTCOMES } from '@/lib/aiRound';

const AiPromptSchema = new Schema(
  {
    stage: { type: Number, required: true, min: 1, max: 3 },
    prompt: { type: String, required: true },
    // Empty when the assistant never answered.
    response: { type: String, default: '' },
    // Absent on exchanges logged before outcomes existed: those were all answered.
    outcome: { type: String, enum: [...AI_EXCHANGE_OUTCOMES], default: 'answered' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const AiRoundSchema = new Schema(
  {
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    stage: { type: Number, default: 1, min: 1, max: 3 },
    stageEnteredAt: { type: Date, default: Date.now },
    prompts: { type: [AiPromptSchema], default: [] },
  },
  { timestamps: true },
);

// One round per student per challenge, so a second round cannot be opened to
// get the assistant back after stage 3.
AiRoundSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const AiRound = mongoose.models.AiRound || mongoose.model('AiRound', AiRoundSchema);

export default AiRound;
