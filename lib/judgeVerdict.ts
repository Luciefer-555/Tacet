/**
 * Per-test-case verdicts. Pure; safe in client code. The runner decides them
 * from its result (lib/runner/policy.ts `runVerdict`); this file only names them.
 */

export type Verdict =
  | 'passed'
  | 'wrong_answer'
  | 'time_limit_exceeded'
  | 'output_limit_exceeded'
  | 'compilation_error'
  | 'runtime_error'
  | 'execution_error';

export const VERDICT_LABELS: Record<Verdict, string> = {
  passed: 'Passed',
  wrong_answer: 'Wrong answer',
  time_limit_exceeded: 'Time limit exceeded',
  output_limit_exceeded: 'Output limit exceeded',
  compilation_error: 'Compilation error',
  runtime_error: 'Runtime error',
  execution_error: 'Execution error',
};

export function verdictLabel(verdict: string | null | undefined, passed: boolean): string {
  return (verdict && VERDICT_LABELS[verdict as Verdict]) || (passed ? 'Passed' : 'Failed');
}
