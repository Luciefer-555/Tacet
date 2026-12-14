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

- Explain-your-code investigation: three sequential Windows API reruns passed the explain probe. Full-suite counts were 241/0, 239/2, and 241/0 (passed/failed). The middle run failed two other probes, one with the same HTML parse symptom. The original log retained only the parse error, so its request, status, full prefix, and emitting line could not be recovered. On clean main, Next dev twice failed to open `.next/dev/server/pages/_app/build-manifest.json` during startup. An unauthenticated GET to the explain endpoint during the second startup failure returned HTTP 500 with `Internal Server Error`. This reproduced an environment failure on main, with no evidence tying that particular manifest error to the original HTML. The explain probe now checks status and content type before decoding and identifies the request and step on failure.

- Direct bypass: `scripts/test-api.mjs`, “stages refuse direct bypass, preserve hidden cases, and unlock from graded attempts,” calls Run, Submit, and problem GET for stage 2 before passing stage 1. Each must return generic 404; Run and Submit bodies must be exactly `{success:false,error:'Problem not found.'}`.
- Legacy behavior: `scripts/staged-problems.test.mjs`, “legacy problems are a single stage without changing their content,” checks `stageList(legacy)` equals the original object in a one-element array, stage 0 is accessible, and stage 1 is refused.
- Pre-unlock content: `scripts/test-api.mjs`, “staged responses never reveal locked content or current hidden cases,” plants distinct statement, starter, visible-case, hidden-case, and hint sentinels in three stages. It serializes student problem, share-code, draft, Run, Submit, hint, submission, ranking, and export responses before and after stage 1 passes. Later-stage sentinels and current-stage hidden input/output must stay absent; the current stage's statement and visible cases must be present. There is no separate student variant-read route: the problem and share-code routes materialize variants. The student review/export route is included and must refuse access. `e2e/staged-problems.spec.ts` also checks that stage 2's statement sentinel is absent from HTML, captured API responses, and local and session storage before unlock. A deliberate temporary change to `/api/challenges/[code]` returning `stages` made the mentor browser test fail on the sentinel; the change was reverted.
- Ranking: `scripts/staged-grading.test.mjs`, “ranking prioritizes completed stages and deepest tier; AI cannot compare different stages,” asserts completion, tier, and AI ordering; `ranking-service/tests/test_staged_ranking.py` checks stage-specific scoring context.
- E2E count: 80 is the full `playwright test` suite (`playwright.config.ts` matches all `e2e/**/*.spec.ts`). Roughly 20 was an earlier mentor/student subset. The staged addition contributes two journeys; the final focused demo runs those plus the original pilot smoke (3 tests).

Full output is saved under the ignored `output/staged-problems/` directory. Each phase has recorded red tests before implementation and a green mentor/student demo before its commit. Final logs use the `final-` prefix; `sample-dry-run.log` records the actual reference executions.

Final counts: 569 unit tests, 240 API checks, 80 full-suite browser tests, and 61 pytest tests passed. TypeScript passed; ESLint reported zero errors and 267 existing warnings. After the final hint fix, a fresh production build and all three focused demo checks passed in `final-demo-reviewed.log`.

Review added a red/green regression ensuring a stage with no hints does not inherit the parent's hints. The full browser run also exposed company-isolation fixtures without company approval; those fixtures now explicitly approve their test companies. The authorization policy was preserved.

The API and browser suites exercise real Next.js handlers, authorization, local MongoDB, persistence, and Chromium. Their Judge0 and ranking services are deterministic local doubles. Python ranking tests mock AI calls. The sample verifier executes real Python subprocesses. Live Judge0, NVIDIA inference, deployed services, and production databases were not contacted. Browser checks build Next.js with webpack and substitute local font responses; no dependencies were added.
