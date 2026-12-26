import mongoose, { Schema, model } from 'mongoose';

const TestResultSchema = new Schema(
  {
    input: { type: String },
    expectedOutput: { type: String },
    actualOutput: { type: String },
    passed: { type: Boolean },
    hidden: { type: Boolean, default: false },
    time: { type: Number, default: null },
    memory: { type: Number, default: null },
    verdict: { type: String, default: null },
  },
  { _id: false }
);

// One entry per graded try. Top-level code/testResults/correctnessScore mirror the best one.
const AttemptSchema = new Schema(
  {
    attemptNo: { type: Number, required: true },
    code: { type: String, default: null },
    language: { type: String, default: null },
    testResults: { type: [TestResultSchema], default: [] },
    passRate: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const SubmissionSchema = new Schema(
  {
    stageProgress: { type: [Schema.Types.Mixed], default: undefined, select: false },
    stageRevision: { type: Number, default: 0, select: false },
    stagesCompleted: { type: Number, default: 0 },
    deepestStageIndex: { type: Number, default: 0 },
    stageTiers: { type: [Number], default: undefined },
    problemId: {
      type: Schema.Types.ObjectId,
      ref: 'Problem',
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      required: false, // no longer strictly required — a file upload can be the submission instead
      default: '',
    },
    fileUrl: {
      type: String,
      default: null,
    },
    fileType: {
      type: String,
      enum: ['pdf', 'pptx', 'docx', 'png', 'jpg', 'jpeg', null],
      default: null,
    },
    extractedContent: {
      type: String,
      default: null,
    },
    code: {
      type: String,
      default: null,
    },
    language: {
      type: String,
      default: null,
    },
    // Multiple choice (D-77): the option chosen for each question, in order.
    answers: {
      type: [Number],
      default: undefined,
    },
    // Set on a challenge the student answered rather than ran (D-77).
    answerKind: {
      type: String,
      enum: ['multiple_choice', 'written'],
      default: undefined,
    },
    // A written answer only: the panel's note against the company's rubric.
    // Advisory, owner-only, and nothing that orders submissions reads it.
    advisoryNote: {
      type: new Schema({
        text: { type: String, default: null, maxlength: 1500 },
        injectionFlagged: { type: Boolean, default: false },
        createdAt: { type: Date, required: true },
      }, { _id: false }),
      default: undefined,
      select: false,
    },
    functionInputs: {
      type: Schema.Types.Mixed,
      default: null,
    },
    runOnly: {
      type: Boolean,
      default: false,
    },
    testResults: {
      type: [TestResultSchema],
      default: [],
    },
    attempts: {
      type: [AttemptSchema],
      default: undefined,
    },
    correctnessScore: {
      type: Number,
      default: null,
    },
    // The tier the pass rate falls in (lib/correctnessTier). Stored because the
    // ranked list is paginated in the database and its first sort key has to be
    // something the database can sort and index.
    correctnessTier: {
      type: Number,
      default: null,
    },
    correctnessGatePassed: {
      type: Boolean,
      default: null,
    },
    status: {
      type: String,
      enum: ['submitted', 'under_review', 'scored', 'failed_gate'],
      default: 'submitted',
    },
    aiScore: {
      type: Number,
      default: null,
    },
    /**
     * The explain-your-code number on rows written before D-67. Nothing writes
     * or reads it now, and a resubmission clears it.
     */
    explainScore: {
      type: Number,
      default: null,
      select: false,
    },
    /**
     * Where this submission is in the AI ranking queue. Grading is synchronous
     * and already recorded in correctnessScore and status; this is only about
     * the slow, rate-limited AI pass, and the student and the reviewer are both
     * shown it. 'unranked' is every submission from before the queue existed,
     * and the one a drain picks up first.
     */
    rankingStatus: {
      type: String,
      enum: ['unranked', 'queued', 'ranking', 'ranked', 'failed', 'judge_failed'],
      default: 'unranked',
    },
    // Judge failures on this attempt, automatic retries included (D-65).
    // MAX_JUDGE_ATTEMPTS of them make it ai_unavailable.
    judgeAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    rankingAttempts: {
      type: Number,
      default: 0,
    },
    rankingRetryAt: {
      type: Date,
      default: null,
    },
    aiFlags: {
      type: [String],
      default: [],
    },
    // A prompt-injection finding (D-63): the AI score is ignored and the
    // submission sorts after the unflagged ones in its tier. Owner-only.
    aiInjectionFlagged: {
      type: Boolean,
      default: false,
    },
    aiInjectionReason: {
      type: String,
      default: null,
      maxlength: 300,
    },
    rankStale: {
      type: Boolean,
      default: false,
    },
    // Problem.testsVersion these results were graded against (0 for older documents).
    gradedTestsVersion: {
      type: Number,
      default: 0,
    },
    // Set while one request re-grades this submission, so re-grades do not overlap.
    regradeClaimedAt: {
      type: Date,
      default: null,
    },
    aiRationale: {
      type: String,
      default: null,
    },
    manualScore: {
      type: Number,
      default: null,
    },
    problemVariantId: {
      type: String,
      default: null,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
    autoPromoted: {
      type: Boolean,
      default: false,
    },
    /**
     * When the problem's owning company shortlisted this candidate. Until it is
     * set, a company sees the work and not the student (lib/blindReview).
     */
    shortlistedAt: {
      type: Date,
      default: null,
    },
    shortlistedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    autoPromotionReason: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

SubmissionSchema.index({ problemId: 1, studentId: 1 }, { unique: true });
// The ranking drain asks for queued submissions whose wait has passed.
SubmissionSchema.index({ rankingStatus: 1, rankingRetryAt: 1 });
// A challenge's submissions in one ranking state (release checks, the AI-unavailable list), oldest first.
SubmissionSchema.index({ problemId: 1, rankingStatus: 1, submittedAt: 1 });
// Ranked list order: pass rate, then AI score, then earliest best attempt.
SubmissionSchema.index({ problemId: 1, correctnessTier: -1, aiScore: -1, submittedAt: 1 });
SubmissionSchema.index({ problemId: 1, stagesCompleted: -1, correctnessTier: -1, deepestStageIndex: -1, aiScore: -1, submittedAt: 1 });

export default mongoose.models.Submission || model('Submission', SubmissionSchema);
