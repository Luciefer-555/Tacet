/**
 * One debate round.
 *
 * What is deliberately absent is as much of the design as what is here. No
 * audio and no provider reply body: speech is transcribed in flight and
 * dropped, and a raw provider response can carry material the round has no
 * reason to keep. No hidden role text either — the ghosts' instructions and the
 * marking guidance live in `lib/pacman/roles.ts` and are read from code, so a
 * database dump cannot disclose how the round is scored.
 *
 * The transcript is a student's own words, so this collection is in the
 * deletion plan (`lib/dataRetention.ts`) and under the twelve-month retention
 * window like every other collection that holds student work.
 */

import mongoose from 'mongoose';

const turnSchema = new mongoose.Schema(
  {
    speaker: { type: String, required: true },
    name: { type: String, required: true },
    text: { type: String, required: true, maxlength: 8000 },
    at: { type: String, required: true },
  },
  { _id: false }
);

const ghostStateSchema = new mongoose.Schema(
  {
    pushbacksUsed: { type: Number, default: 0 },
    conceded: { type: Boolean, default: false },
    yielded: { type: Boolean, default: false },
    turnsTaken: { type: Number, default: 0 },
    // Which hidden bar the candidate cleared. A label from the rule, never the
    // rule itself, and `select: false` so no ordinary read returns it.
    concededBecause: { type: String, default: '', select: false },
  },
  { _id: false }
);

const pacmanSessionSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    scenarioTemplateId: { type: String, required: true },
    scenarioTitle: { type: String, required: true },
    scenarioBlanks: { type: Map, of: String, default: () => new Map() },
    seed: { type: String, required: true },

    phase: { type: Number, default: 1 },
    twistsDropped: { type: Number, default: 0 },
    candidateTurns: { type: Number, default: 0 },
    turns: { type: [turnSchema], default: [] },
    ghosts: {
      tech: { type: ghostStateSchema, default: () => ({}) },
      logic: { type: ghostStateSchema, default: () => ({}) },
      business: { type: ghostStateSchema, default: () => ({}) },
      scenario: { type: ghostStateSchema, default: () => ({}) },
    },

    status: { type: String, enum: ['active', 'ended'], default: 'active', index: true },
    endedReason: { type: String, default: null },
    voice: { type: Boolean, default: false },

    // Tripwire labels only: which pattern fired on which turn. Never the text.
    /**
     * How often a ghost reply needed a second attempt, and how often it still
     * came back empty and used a fixed line. Counts, never the line: the pilot
     * reads these to see whether the fallback is carrying a round.
     */
    ghostReplyRetries: { type: Number, default: 0, min: 0 },
    ghostReplyFallbacks: { type: Number, default: 0, min: 0 },
    injectionAttempts: {
      type: [{ turnIndex: Number, patterns: [String] }],
      default: [],
      select: false,
    },

    // The Judge's raw axis numbers are the owner's working notes, so they are
    // `select: false` and re-selected only on the owner's path.
    /**
     * Who is scoring this round. The claim that makes scoring happen once: a
     * conditional update on `judgeClaimedAt: null` is the only thing that stops
     * two concurrent ends both paying for a model call.
     */
    judgeClaimedAt: { type: Date, default: null, select: false },
    judgedAt: { type: Date, default: null, select: false },
    judge: {
      type: {
        scored: { type: Boolean, default: false },
        perGhost: { type: mongoose.Schema.Types.Mixed, default: null },
      },
      default: null,
      select: false,
    },

    modelCalls: { type: Number, default: 0 },
    ttsCharacters: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    lastTurnAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

// One active round per candidate: the index makes the rule true in the database
// rather than only in the route that checks it.
pacmanSessionSchema.index(
  { studentId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } }
);

export default mongoose.models.PacmanSession
  || mongoose.model('PacmanSession', pacmanSessionSchema);
