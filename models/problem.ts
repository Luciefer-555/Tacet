import mongoose, { Document, Model, Schema, Types } from 'mongoose';
import { TAGGABLE_AXES } from '@/lib/skillProfile';
import { SUBMISSION_LANGUAGE_VALUES } from '@/lib/challengeLanguages';
import { TEMPLATE_KINDS, type TemplateKind } from '@/lib/problemTemplates';
import { stagesSchema, type ProblemStage } from '@/lib/problemStages';
import { testCaseText } from '@/models/testCaseText';

export interface RequiredSkill {
  name: string;
  weight: number;
}

export interface ProblemVariant {
  variantId: string;
  title: string;
  description: string;
  generationFailed?: boolean;
}

export interface TestCase {
  input: string;
  expectedOutput: string;
  hidden: boolean;
}

export interface ProblemDocument extends Document {
  stages?: ProblemStage[];
  title: string;
  description: string;
  archetype?: string;
  difficulty: string;
  status: string;
  companyId?: string;
  collegeIds?: string[];
  collegeId?: string;
  timeLimit?: number;
  maxAttempts?: number;
  testsVersion?: number;
  quiz?: Array<{ prompt: string; options: string[] }>;
  quizKey?: number[];
  opensAt?: Date;
  closesAt?: Date | null;
  /** Ranked results are a draft until the owner releases them (D-53). */
  resultsReleasedAt?: Date | null;
  resultsReleasedBy?: Types.ObjectId | null;
  /** The deadline sweep's bookkeeping for this challenge (lib/rankSweep). */
  autoRank?: {
    leaseUntil?: Date | null;
    checkedAt?: Date | null;
    noticeClaimUntil?: Date | null;
    noticeKind?: 'ready' | 'failed' | null;
    noticeSentAt?: Date | null;
    doneAt?: Date | null;
  };
  problemType: 'company' | 'mentor_challenge';
  problemFormat: 'open_ended' | 'coding';
  /** Which template it was posted from. Absent on older challenges: see templateOf. */
  templateKind?: TemplateKind;
  gradingMode?: 'stdin_stdout' | 'function_signature';
  functionName?: string;
  parameters?: { name: string; type: string }[];
  returnType?: string;
  functionTestCases?: {
    inputs: Record<string, any>;
    expectedOutput: any;
    hidden: boolean;
  }[];
  language?: string;
  visibility?: 'open' | 'restricted';
  sourceUrl?: string | null;
  sourceLicence?: string | null;
  sourceFetchedAt?: Date | null;
  sourceCompany?: string | null;
  hintsEnabled?: boolean;
  hintTierWaitSeconds?: number[];
  shareCode?: string;
  shareExpiresAt?: Date | null;
  shareRevokedAt?: Date | null;
  enabledLanguages?: string[];
  starterCode?: Record<string, string>;
  dataFiles?: Array<{ path: string; content: string }>;
  testCases: TestCase[];
  referenceSolution?: string;
  referenceLanguage?: string | null;
  postedBy: Types.ObjectId;
  postedByRole: string;
  requiredSkills: RequiredSkill[];
  /** Axes of the skill profile this problem is evidence for (spec 7). */
  skillTags?: string[];
  rubric?: string;
  datasetSummary?: string;
  variants: ProblemVariant[];
  seededVariants?: {
    enabled: boolean;
    slots: Array<{ name: string; type: 'int' | 'choice'; min?: number; max?: number; step?: number; options?: string[] }>;
  };
  aiRound?: { enabled: boolean };
  promptInjection?: { enabled: boolean };
  hints?: { enabled: boolean; tiers: Array<{ tier: number; text: string }> };
  createdAt: Date;
}

const RequiredSkillSchema = new Schema<RequiredSkill>(
  {
    name: { type: String, required: true, trim: true },
    weight: { type: Number, required: true, min: 0, default: 1 },
  },
  { _id: false }
);

const ProblemSchema = new Schema<ProblemDocument>(
  {
    stages: { type: [Schema.Types.Mixed], default: undefined, select: false,
      validate: { validator: (value: unknown) => value === undefined || stagesSchema.safeParse(value).success, message: 'Invalid ordered stages.' } },
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true },
    archetype: { type: String, trim: true },
    difficulty: {
      type: String,
      required: true,
      enum: ['Easy', 'Medium', 'Hard'],
    },
    status: {
      type: String,
      default: 'open',
      enum: ['open', 'closed', 'draft'],
    },
    companyId: { type: String, trim: true },
    collegeIds: { type: [String], default: undefined },
    collegeId: { type: String, trim: true, index: true },
    timeLimit: { type: Number, default: null },
    // Coding challenges only; timed tests and other formats always allow one attempt.
    maxAttempts: { type: Number, min: 1, max: 10, default: 3 },
    // Bumped whenever test cases are edited; submissions graded at an older version are stale.
    testsVersion: { type: Number, default: 0 },
    opensAt: { type: Date, default: null },
    // After closesAt, Run and Submit are refused; timed sessions end by then.
    closesAt: { type: Date, default: null },
    // Ranked results stay a draft, hidden from students, until the owner
    // clicks Release (D-53). Set once; the release is in ApprovalAudit.
    resultsReleasedAt: { type: Date, default: null },
    resultsReleasedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    // Written only by the deadline sweep (lib/rankSweep). Every field is a
    // date so that a claim is one atomic findOneAndUpdate and a crash halfway
    // leaves a lease that simply runs out.
    autoRank: {
      leaseUntil: { type: Date, default: null },
      checkedAt: { type: Date, default: null },
      noticeClaimUntil: { type: Date, default: null },
      noticeKind: { type: String, enum: ['ready', 'failed', null], default: null },
      noticeSentAt: { type: Date, default: null },
      doneAt: { type: Date, default: null },
    },
    problemType: {
      type: String,
      enum: ['company', 'mentor_challenge'],
      default: 'company',
      index: true,
    },
    problemFormat: {
      type: String,
      enum: ['open_ended', 'coding'],
      default: 'open_ended',
    },
    // Set once, when the challenge is posted (lib/problemTemplates.ts).
    templateKind: { type: String, enum: [...TEMPLATE_KINDS], default: undefined },
    // Multiple choice (D-77): what students see, and the company's marks apart from it.
    quiz: {
      type: [new Schema({ prompt: { type: String, required: true }, options: { type: [String], required: true } }, { _id: false })],
      default: undefined,
    },
    quizKey: { type: [Number], default: undefined, select: false },
    gradingMode: {
      type: String,
      enum: ['stdin_stdout', 'function_signature'],
      default: 'stdin_stdout',
    },
    functionName: { type: String },
    parameters: [{
      name: { type: String, required: true },
      type: { type: String, required: true },
      _id: false,
    }],
    returnType: { type: String },
    functionTestCases: [{
      inputs: { type: Schema.Types.Mixed, required: true },
      expectedOutput: { type: Schema.Types.Mixed },
      hidden: { type: Boolean, default: false },
      _id: false,
    }],
    language: {
      type: String,
      enum: SUBMISSION_LANGUAGE_VALUES,
      default: null,
    },
    visibility: {
      type: String,
      enum: ['open', 'restricted'],
      default: 'restricted',
      index: true,
    },
    sourceUrl: { type: String, trim: true, default: null },
    sourceLicence: { type: String, trim: true, default: null },
    sourceFetchedAt: { type: Date, default: null },
    sourceCompany: { type: String, trim: true, default: null },
    hintsEnabled: { type: Boolean, default: false },
    hintTierWaitSeconds: { type: [Number], default: [30, 120, 300] },
    shareCode: { type: String, trim: true, uppercase: true },
    shareExpiresAt: { type: Date, default: null },
    shareRevokedAt: { type: Date, default: null },
    enabledLanguages: { type: [String], enum: SUBMISSION_LANGUAGE_VALUES, default: undefined },
    starterCode: { type: Schema.Types.Mixed, default: {} },
    // Multi-file challenges (D-77): the files a student reads but does not edit, a dataset among them.
    dataFiles: { type: [new Schema({ path: { type: String, required: true }, content: { type: String, default: '' } }, { _id: false })], default: undefined },
    testCases: {
      type: [
        new Schema<{ input: string; expectedOutput: string; hidden: boolean }>(
          {
            input: testCaseText('input'),
            expectedOutput: testCaseText('expectedOutput'),
            hidden: { type: Boolean, default: false },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    referenceSolution: {
      type: String,
      select: false,
    },
    /**
     * Per-student seeded variants (spec 1). Off unless a mentor switches it on,
     * so no existing challenge changes. `slots` is validated by
     * `validateSlotSpec` in lib/seededVariants.ts before it is written, and
     * `assertAuthorable` in lib/variantInstances.ts refuses a challenge whose
     * placeholders and slots disagree.
     */
    seededVariants: {
      type: new Schema(
        {
          enabled: { type: Boolean, default: false },
          slots: {
            type: [
              new Schema(
                {
                  name: { type: String, required: true },
                  type: { type: String, required: true, enum: ['int', 'choice'] },
                  min: { type: Number },
                  max: { type: Number },
                  step: { type: Number },
                  options: { type: [String], default: undefined },
                },
                { _id: false },
              ),
            ],
            default: [],
          },
        },
        { _id: false },
      ),
      default: () => ({ enabled: false, slots: [] }),
    },
    /**
     * The AI-assisted round (spec 4). Off unless the challenge's owner switches
     * it on, so no existing challenge gains an assistant. When it is off the
     * round routes answer as though the round does not exist.
     */
    aiRound: {
      type: new Schema({ enabled: { type: Boolean, default: false } }, { _id: false }),
      default: () => ({ enabled: false }),
    },
    /**
     * The prompt-injection challenge (spec 5). Off unless the owner switches it
     * on. Turning it on replaces the challenge's test cases with the corpus in
     * lib/promptInjection.ts, so the harden phase is graded by the ordinary
     * coding path.
     */
    promptInjection: {
      type: new Schema({ enabled: { type: Boolean, default: false } }, { _id: false }),
      default: () => ({ enabled: false }),
    },
    /**
     * The hint bulb (spec 6). Off by default, and only ever shown on an untimed
     * public practice problem — the company that owns a challenge can switch it
     * off at any time, which is what `enabled: false` is for. The tiers are
     * written by the author; validated by `validateHintTiers` in lib/hints.ts.
     */
    hints: {
      type: new Schema(
        {
          enabled: { type: Boolean, default: false },
          tiers: {
            type: [new Schema({ tier: { type: Number, required: true, min: 1, max: 3 }, text: { type: String, required: true } }, { _id: false })],
            default: [],
          },
        },
        { _id: false },
      ),
      default: () => ({ enabled: false, tiers: [] }),
    },
    // Language of a mentor-pasted reference solution (verify-tests). Never sent to students.
    referenceLanguage: {
      type: String,
      enum: [...SUBMISSION_LANGUAGE_VALUES, null],
      default: null,
      select: false,
    },
    postedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // Mongoose-level enforcement: hiring_manager or mentor can be stored here.
    // Additionally enforced at the MongoDB collection level via $jsonSchema
    // validator (see scripts/mongo-problem-validator.ts).
    postedByRole: {
      type: String,
      required: true,
      enum: ['hiring_manager', 'mentor'],
    },
    requiredSkills: { type: [RequiredSkillSchema], default: [] },
    /**
     * Which skill-profile axes this problem is evidence for (spec 7). A fixed
     * vocabulary, because an axis is only comparable across students if the
     * tag means the same thing on every problem. Empty falls back to what the
     * problem itself says — see axesForProblem in lib/skillProfile.ts.
     */
    skillTags: {
      type: [String],
      default: [],
      enum: TAGGABLE_AXES,
    },
    rubric: { type: String },
    datasetSummary: { type: String },
    variants: {
      type: [
        new Schema<{ variantId: string; title: string; description: string; generationFailed?: boolean }>(
          {
            variantId: { type: String, required: true },
            title: { type: String, required: true },
            description: { type: String, default: '' },
            generationFailed: { type: Boolean, default: false },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    createdAt: { type: Date, default: Date.now },
  },
  {
    timestamps: false,
  }
);

ProblemSchema.index({ postedBy: 1 });
// A company's dashboard lists its own challenges, newest first.
ProblemSchema.index({ companyId: 1, createdAt: -1 });
ProblemSchema.index({ status: 1, difficulty: 1 });
ProblemSchema.index({ shareCode: 1 }, { unique: true, sparse: true });
// The deadline sweep: closed, not finished, least recently looked at first.
ProblemSchema.index({ 'autoRank.doneAt': 1, 'autoRank.checkedAt': 1, closesAt: 1 });

export const Problem: Model<ProblemDocument> =
  mongoose.models.Problem || mongoose.model<ProblemDocument>('Problem', ProblemSchema);

export default Problem;
