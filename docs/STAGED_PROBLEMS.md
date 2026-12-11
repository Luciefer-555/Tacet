# Staged problems

Problems may carry an ordered `stages` array. Omitting it preserves the existing single-stage behavior. The current authoring surface is the problem create/edit API; the student workspace provides the stage stepper.

Each stage has `title`, `description`, `starterCode`, visible and hidden `testCases`, `referenceSolution`, and `referenceLanguage`. Optional `unlockThreshold` is a hidden-test pass fraction from 0.01 to 1, defaulting to 1. Optional `independent: true` uses that stage's starter instead of the previous accepted code. Optional `hints` contains `enabled` and consecutive `{ tier, text }` entries; hints remain practice-only.

The parent controls languages, timing, attempt limits, access, and seeded-variant slots. Each stage uses the same parent/student seed with separate cached cases. The existing policy keeps seeded variants on restricted assessments. Stage definitions are private, and authors cannot replace them after a submission exists.

Student problem reads accept a zero-based `stageIndex` query parameter. Run, submit, and timed draft requests accept `stageIndex` in their JSON body. An omitted index selects stage zero. `lib/access.ts` refuses locked stages before their content or grading can be used. Safe responses expose stage titles, states, tiers, and attempt counts; they omit future statements, references, and hidden cases.

Attempts are counted per stage. A timed challenge shares one clock across stages. Ranking compares stages completed, deepest-stage correctness tier, stage index, AI score, then submission time. The stage index confines AI comparisons to the same stage and tier. Reviewers receive completion/depth and per-stage tiers through the existing blind-review projection; raw AI scores retain the existing owner-only policy. Explain-your-code opens once after all stages pass or attempts on the deepest unfinished stage are exhausted.

## Sample and dry-run

`problems/pilot/staged-token-predictor.json` is one original three-stage exercise: tokenize ASCII words/numbers, count adjacent token pairs, then predict the most frequent next token with a lexical tie-break. It uses only Python's standard library. Each stage has three visible and five hidden cases, for 24 executions in total. This is not the deferred numeric mini-transformer track.

Run from the repository root:

```powershell
npm run seed:open -- --file=problems/pilot/staged-token-predictor.json
```

The verified seeder executes every stage reference against that stage's cases, reports only verdicts for hidden cases, and defaults to dry-run. No `--apply` was used for this work. The observed result was 24 passing cases, zero created, zero updated, and no database connection.

## Evidence

Full output is saved under the ignored `output/staged-problems/` directory. Each phase has recorded red tests before implementation and a green mentor/student demo before its commit. Final logs use the `final-` prefix; `sample-dry-run.log` records the actual reference executions.

Final counts: 569 unit tests, 240 API checks, 80 full-suite browser tests, and 61 pytest tests passed. TypeScript passed; ESLint reported zero errors and 267 existing warnings. After the final hint fix, a fresh production build and all three focused demo checks passed in `final-demo-reviewed.log`.

Review added a red/green regression ensuring a stage with no hints does not inherit the parent's hints. The full browser run also exposed company-isolation fixtures without company approval; those fixtures now explicitly approve their test companies. The authorization policy was preserved.

The API and browser suites exercise real Next.js handlers, authorization, local MongoDB, persistence, and Chromium. Their Judge0 and ranking services are deterministic local doubles. Python ranking tests mock AI calls. The sample verifier executes real Python subprocesses. Live Judge0, NVIDIA inference, deployed services, and production databases were not contacted. Browser checks build Next.js with webpack and substitute local font responses; no dependencies were added.
