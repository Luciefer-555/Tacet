/**
 * One student's hint usage on one practice problem (spec 6).
 *
 * `startedAt` is the clock the tier delays are measured from, and it is set
 * once, when the student first opens the bulb. `unlocked` is the record: which
 * tiers they took and when. Nothing here is ever removed, so a student cannot
 * reset the clock or un-take a hint by reloading.
 */

import mongoose, { Schema } from 'mongoose';

const TakenHintSchema = new Schema(
  {
    tier: { type: Number, required: true, min: 1, max: 3 },
    takenAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const HintRoundSchema = new Schema(
  {
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    startedAt: { type: Date, default: Date.now },
    unlocked: { type: [TakenHintSchema], default: [] },
  },
  { timestamps: true },
);

HintRoundSchema.index({ problemId: 1, studentId: 1 }, { unique: true });

const HintRound = mongoose.models.HintRound || mongoose.model('HintRound', HintRoundSchema);

export default HintRound;

const StageHintSchema = HintRoundSchema.clone();
StageHintSchema.add({ stageIndex: { type: Number, required: true } });
StageHintSchema.clearIndexes();
StageHintSchema.index({ problemId: 1, studentId: 1, stageIndex: 1 }, { unique: true });
export const StageHintRound = mongoose.models.StageHintRound || mongoose.model('StageHintRound', StageHintSchema);
