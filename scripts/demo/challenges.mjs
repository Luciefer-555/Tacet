/**
 * The challenges the local demo posts as TACET, one of each kind a company can
 * post, taken from the pilot problems. The pilot set has no broken program, so
 * the two that start from code are a pilot solution with a mistake put in.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { newDraft } from '../../lib/postingForm.ts';

export const DEMO_CHALLENGES = [
  { key: 'algorithm', kind: 'algorithm', problem: 'tacet-stable-ranks' },
  { key: 'sql', kind: 'sql', problem: 'sql-refund-rate-by-plan' },
  { key: 'mongo', kind: 'mongo', problem: 'mongo-duplicate-contacts' },
  {
    key: 'debugging', kind: 'debugging', problem: 'python-retry-backoff-schedule',
    title: 'Fix the bug: a retry schedule that ignores its cap',
    intro: 'The program below has a bug. Find it and fix it.',
    mistake: ['wait = min(wait * 2, cap)', 'wait = wait * 2'],
  },
  {
    key: 'code_review', kind: 'code_review', problem: 'security-token-claim-check',
    title: 'Review: the token check before it ships',
    intro: 'A colleague wrote the program below. Review it and hand back a corrected version.',
    mistake: ['elif int(expiry) <= now:', 'elif int(expiry) < now:'],
  },
  {
    key: 'multiple_choice', kind: 'multiple_choice',
    title: 'Quick check: HTTP and data structures',
    intro: 'One answer per question. You can submit once.',
    questions: [
      { prompt: 'Which status code means the resource was not found?', options: ['403', '404', '500'], correct: 1 },
      { prompt: 'Which structure gives back the most recently added item first?', options: ['Stack', 'Queue'], correct: 0 },
      { prompt: 'Binary search needs the list to be what?', options: ['Short', 'Sorted', 'Unique'], correct: 1 },
    ],
  },
  {
    key: 'written', kind: 'written',
    title: 'In your own words: caching',
    intro: 'How would you expire entries in a small cache? Say what your choice costs.',
    rubric: 'Describes one way to expire entries and names at least one thing it costs.',
  },
];

function draftFor(root, { kind, problem, title, intro, mistake, questions, rubric }) {
  if (questions) return { ...newDraft(), kind, title, description: intro, closesAt: '', questions };
  if (rubric) return { ...newDraft(), kind, title, description: intro, closesAt: '', rubric };
  const source = JSON.parse(readFileSync(path.join(root, 'problems', 'pilot', `${problem}.json`), 'utf8'));
  const shared = {
    ...newDraft(),
    kind,
    title: title ?? source.title,
    description: intro ? `${intro}\n\n${source.statement}` : source.statement,
    difficulty: source.difficulty,
    // No closing date: the demo must still be open next month.
    closesAt: '',
  };
  if (kind === 'sql' || kind === 'mongo') {
    return {
      ...shared,
      schemaDefinition: source.schemaDefinition,
      referenceQuery: source.referenceQuery,
      rowOrderMatters: source.resultComparisonMode === 'ordered',
    };
  }
  let starterCode = source.starterCode?.python ?? '';
  if (mistake) {
    const [right, wrong] = mistake;
    if (!source.referenceSolution.includes(right)) throw new Error(`${problem} no longer contains: ${right}`);
    starterCode = source.referenceSolution.replace(right, wrong);
  }
  return {
    ...shared,
    language: 'python',
    referenceLanguage: 'python',
    tests: source.testCases.map(({ input, expectedOutput, hidden }) => ({ input, expectedOutput, hidden })),
    referenceSolution: source.referenceSolution,
    starterCode,
  };
}

export function demoDrafts(root) {
  return DEMO_CHALLENGES.map((challenge) => draftFor(root, challenge));
}

/**
 * What the two students who have already submitted wrote, per challenge. Both
 * are correct and written differently, so ranking has something to compare.
 */
export const DEMO_SUBMISSIONS = {
  multiple_choice: [[1, 0, 1], [1, 1, 1]], // one all right, one with a slip
  written: [
    { content: 'Give every entry a time to live and drop it when it is next read. No timer is needed, but stale entries hold memory until then.' },
    { content: 'Keep the least recently used order and evict the oldest when full. It bounds memory, at the cost of bookkeeping on every read.' },
  ],
  algorithm: [
    null, // the pilot reference solution
    `import sys


def main():
    lines = sys.stdin.read().split("\\n")
    runs_count, size = map(int, lines[0].split())
    runs = []
    for k in range(runs_count):
        block = lines[1 + k * size: 1 + (k + 1) * size]
        scores = {name: int(value) for name, value in (line.split() for line in block)}
        runs.append({name: 1 + sum(other > value for other in scores.values()) for name, value in scores.items()})
    names = list(runs[0])
    above = {a: sum(all(run[a] < run[b] for run in runs) for b in names) for a in names}
    for name in sorted(names, key=lambda a: (-above[a], a)):
        print(name, "above", above[name])
    print("stable", sum(above.values()), "of", size * (size - 1) // 2)


main()
`,
  ],
  debugging: [
    null,
    `import sys

base, cap, deadline, attempts = map(int, sys.stdin.read().split())
at, wait = 0, base
while attempts and at <= deadline:
    print(at)
    at += min(wait, cap)
    wait *= 2
    attempts -= 1
`,
  ],
};
