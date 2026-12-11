import { z } from 'zod';
import { tierOfPassRate } from './correctnessTier';

export const problemStageSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().min(1).max(64 * 1024),
  starterCode: z.record(z.string(), z.string().max(64 * 1024)),
  testCases: z.array(z.object({ input: z.string().max(32 * 1024), expectedOutput: z.string().max(32 * 1024), hidden: z.boolean() })).min(2).max(50)
    .refine(cases => cases.some(c => c.hidden) && cases.some(c => !c.hidden), 'Each stage needs visible and hidden cases.'),
  unlockThreshold: z.number().min(0.01).max(1).default(1),
  independent: z.boolean().default(false),
  referenceSolution: z.string().min(1).max(64 * 1024).optional(),
  referenceLanguage: z.string().optional(),
  hints: z.object({ enabled: z.boolean(), tiers: z.array(z.object({ tier: z.number().int().min(1).max(3), text: z.string().min(1).max(400) })).max(3)
    .refine(tiers => tiers.every((tier, index) => tier.tier === index + 1), 'Hint tiers must start at one and be consecutive.') }).optional(),
});
export const stagesSchema = z.array(problemStageSchema).min(1).max(10);
export type ProblemStage = z.infer<typeof problemStageSchema>;
export interface StageProgress {
  stageIndex: number;
  testsVersion: number;
  hiddenPassRate: number;
  correctnessScore: number;
  acceptedCode?: string;
  acceptedLanguage?: string;
}
export interface StagedProblem {
  stages?: ProblemStage[];
  testsVersion?: number;
  title?: string;
  starterCode?: Record<string, string>;
}

export function stageList<T extends StagedProblem>(problem: T): Array<ProblemStage | T> {
  return problem.stages?.length ? problem.stages : [problem];
}
export function stagePassed(problem: StagedProblem, progress: StageProgress[], index: number): boolean {
  const row = progress.find(p => p.stageIndex === index && p.testsVersion === (problem.testsVersion ?? 0));
  return !!row && Number.isFinite(row.hiddenPassRate) && row.hiddenPassRate >= (problem.stages?.[index]?.unlockThreshold ?? 1);
}
export function completedStages(problem: StagedProblem, progress: StageProgress[]): number {
  let count = 0;
  while (count < stageList(problem).length && stagePassed(problem, progress, count)) count++;
  return count;
}
export function stageStarter(problem: StagedProblem, progress: StageProgress[], index: number): Record<string, string> {
  const stage = stageList(problem)[index];
  const starter = { ...stage?.starterCode };
  const previous = progress.find(p => p.stageIndex === index - 1);
  if (index > 0 && !problem.stages?.[index]?.independent && stagePassed(problem, progress, index - 1) && previous?.acceptedLanguage && previous.acceptedCode) {
    starter[previous.acceptedLanguage] = previous.acceptedCode;
  }
  return starter;
}
export function stageSummary(problem: StagedProblem, progress: StageProgress[], current: number) {
  const completed = completedStages(problem, progress);
  return stageList(problem).map((stage, index) => ({
    index, title: stage.title ?? `Stage ${index + 1}`,
    state: index < completed ? 'passed' : index > completed ? 'locked' : index === current ? 'current' : 'available',
    tier: tierOfPassRate(progress.find(p => p.stageIndex === index && p.testsVersion === (problem.testsVersion ?? 0))?.correctnessScore ?? 0),
  }));
}
