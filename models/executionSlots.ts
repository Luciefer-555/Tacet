import mongoose, { Model, Schema } from 'mongoose';

interface ExecutionSlotsDocument extends mongoose.Document<string> {
  _id: string;
  leases: Array<{ id: string; expiresAt: Date }>;
}

// One document per pool (e.g. "runner"). Each lease is one Run/Submit request
// using the code runner; expired leases are dropped on the next acquire, so a crashed
// request cannot hold a slot for longer than its lease.
const ExecutionSlotsSchema = new Schema<ExecutionSlotsDocument>(
  {
    _id: { type: String, required: true },
    leases: {
      type: [new Schema({ id: { type: String, required: true }, expiresAt: { type: Date, required: true } }, { _id: false })],
      default: [],
    },
  },
  { timestamps: false }
);

const ExecutionSlots: Model<ExecutionSlotsDocument> =
  mongoose.models.ExecutionSlots || mongoose.model<ExecutionSlotsDocument>('ExecutionSlots', ExecutionSlotsSchema);

export default ExecutionSlots;
