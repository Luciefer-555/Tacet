/** Per-test-case verdicts from Judge0 status ids. Pure; safe in client code. */

export type Verdict =
  | 'passed'
  | 'wrong_answer'
  | 'time_limit_exceeded'
  | 'compilation_error'
  | 'runtime_error'
  | 'execution_error';

export const VERDICT_LABELS: Record<Verdict, string> = {
  passed: 'Passed',
  wrong_answer: 'Wrong answer',
  time_limit_exceeded: 'Time limit exceeded',
  compilation_error: 'Compilation error',
  runtime_error: 'Runtime error',
  execution_error: 'Execution error',
};

/**
 * Judge0 status ids: 3 Accepted, 5 Time Limit Exceeded, 6 Compilation Error,
 * 7-12 Runtime Error variants, 13 Internal Error, 14 Exec Format Error.
 * TACET compares output itself, so Accepted becomes passed or wrong_answer.
 * A missing status (older responses) falls back to the output comparison.
 */
export function verdictFor(statusId: number | null | undefined, outputMatches: boolean): Verdict {
  if (statusId === null || statusId === undefined || statusId === 3) {
    return outputMatches ? 'passed' : 'wrong_answer';
  }
  if (statusId === 5) return 'time_limit_exceeded';
  if (statusId === 6) return 'compilation_error';
  if (statusId >= 7 && statusId <= 12) return 'runtime_error';
  return 'execution_error';
}

export function verdictLabel(verdict: string | null | undefined, passed: boolean): string {
  return (verdict && VERDICT_LABELS[verdict as Verdict]) || (passed ? 'Passed' : 'Failed');
}
