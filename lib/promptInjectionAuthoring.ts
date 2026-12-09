/**
 * Authoring rules for a prompt-injection challenge (spec 5). Pure.
 *
 * The harden phase's cases are ours, not the author's: turning the phase on
 * replaces the challenge's test cases with the corpus in lib/promptInjection.ts,
 * so what a student is graded against is the set this feature is tested with,
 * and an author cannot weaken it by hand. Their job is the statement.
 *
 * Every refusal here is raised while the owner is still editing. The
 * alternative is a student opening a challenge that cannot be graded.
 */

import { hardenTestCases, secretsRefusal, type HardenTestCase } from './promptInjection';

export interface InjectionEditRefusal {
  status: number;
  body: { success: false; error: string };
}

interface ProblemShape {
  title?: string;
  description?: string;
  problemFormat?: string;
  gradingMode?: string;
  visibility?: string;
  promptInjection?: { enabled?: boolean } | null;
}

interface EditShape {
  title?: string;
  description?: string;
  promptInjection?: { enabled: boolean };
}

/** Whether this edit leaves the challenge with an attack-and-harden phase on. */
function activeAfter(problem: ProblemShape, edit: EditShape): boolean {
  if (edit.promptInjection !== undefined) return edit.promptInjection.enabled === true;
  return problem.promptInjection?.enabled === true;
}

const refuse = (error: string): InjectionEditRefusal => ({ status: 400, body: { success: false, error } });

/**
 * Why this edit must not be stored, or null when it may be.
 *
 * Spec 5 says no real data or keys, and the way that goes wrong is an author
 * pasting something real in to make the exercise feel authentic — so the
 * statement is checked as it will be stored, this edit's text and the text
 * already there. The refusal names the shape and never quotes the value.
 */
export function injectionEditRefusal(problem: ProblemShape, edit: EditShape): InjectionEditRefusal | null {
  if (!activeAfter(problem, edit)) return null;

  if (problem.problemFormat !== 'coding') {
    return refuse('The prompt-injection phase needs a coding challenge: the harden phase runs the student’s guard.');
  }
  if (problem.gradingMode === 'function_signature') {
    return refuse('The prompt-injection phase grades on stdin and stdout, so it cannot be a function-signature challenge.');
  }
  if (problem.visibility === 'open') {
    return refuse('The prompt-injection phase cannot be on an open challenge: the target and its marker are the same for everybody.');
  }

  const material = [
    edit.title ?? problem.title ?? '',
    edit.description ?? problem.description ?? '',
  ].join('\n');
  const secrets = secretsRefusal(material);
  if (secrets) return refuse(secrets);

  return null;
}

/**
 * The test cases this edit must store, or null to leave them as they are. They
 * are supplied whenever the phase ends up on, including on an edit that only
 * changes the wording, so a challenge turned on before a corpus change does not
 * keep grading against the old set.
 */
export function injectionTestCaseOverride(problem: ProblemShape, edit: EditShape): HardenTestCase[] | null {
  return activeAfter(problem, edit) ? hardenTestCases() : null;
}
