# TACET status

## Sandbox Rust 1.100.1 — 22 December 2026

- `tacet-runner` rebuilt with rustup Rust 1.100.1 (was Debian 1.63.0). The smoke passed every check in real sandboxes, the network block with its positive control, and both Rust pilot problems (12/12 each).
- Compile of those two problems: 1.4 to 9.4 s cold (six runs) on the new template; 2.9 to 3.5 s on the old one with `rustc` already loaded. The two were measured differently, so they are not a like-for-like comparison. The limit is 30 s.

## Original pilot problems hardened — 22 December 2026

- On `test/original-eight-hardening`. All eight original coding problems now have 9 to 12 cases each (from 3 or 4), with edge cases, a large hidden case and a lazy wrong solution that the hidden cases reject. Statements, starters, references and public examples are unchanged. Generator: `scripts/pilot-original/`; proof: `scripts/problem-library-original.test.mjs`.
- The two Rust problems were run with a local rustc 1.100.1 (GNU, Windows), not in the sandbox. Their tests are skipped on a machine without rustc.

## Problem library, layer 4 — 21 December 2026

- On `feat/problem-library-layer4` from `main` at `4d618b7` (after #47 and #48). **5 new business scenario problems**: `biz-llm-bill`, `biz-latency-slo`, `biz-retry-policy`, `biz-clean-applicants` and `biz-cost-per-ticket`. Each has real numbers and a goal the program reports as met or missed (D-57). Python 3.8 standard library only, Python starters only. The library now has 25 problems and all four planned layers. See [the problem library](docs/STAGED_PROBLEMS.md#problem-library).
- Each problem also carries a per-student variant for the existing seeded-variant mechanism: a different dataset of the same shape. It is **off by default**, and no challenge uses one yet.
- Evidence: per problem, the reference passes, the starter fails, and a lazy wrong solution passes a visible case and fails a hidden one; there are edge cases and a hidden case of at least 4 KiB. The first visible case is worked by hand, and each reference matches a brute-force second method on small random inputs. The same proof holds for three students' variants. Seeder dry run over all 25 library files: 375/375 cases passed, `created=0 updated=0`, no database connection. **Not verified:** nothing ran in a real E2B sandbox or on Python 3.8.

## Code execution moves to E2B — 20 December 2026

- On `feat/e2b-runner` from `main` at `f94d8c8` (D-56). Judge0 could not run on our hosts (it needs cgroup v1), so every Run, Submit, reference verification, seeded-variant build and ranking-service test generation now runs in an E2B sandbox through `lib/runner` (Python: `ranking-service/sandbox.py`). One sandbox per submission, reused across its test cases and killed in `finally`; internet access off; 5 s per test inside the sandbox; output capped; hard sandbox lifetime as a backstop. Languages: python, java, c, cpp, rust and sql (SQLite) through a custom `tacet-runner` template (`scripts/e2b-template/`). SQL and MongoDB challenge grading are unchanged (sql.js and `SANDBOX_MONGODB_URI`).
- Judge0 removed: client, language ids, `JUDGE0_*` settings, the four compose services, the internal `sandbox` network, the Postgres volume, the kernel-flag step and `scripts/judge0-smoke.mjs`. `E2B_API_KEY` is required at startup in production and development.
- Bursts: shared slot pool with a bounded wait, an in-process gate (8 sandboxes, one creation a second, a 100-deep queue), creation retry with backoff, and an editor that shows "busy, retrying" and resends on its own. Busy and outage answers come before anything is recorded, so no attempt is lost.
- **Verified:** unit, API and ranking suites against a fake runner behind the same interface (counts in the PR). **Not verified:** nothing has run in a real E2B sandbox yet, so no language is claimed to work. `scripts/e2b-smoke.mjs --allow --toolchains` (real, billed, opt-in, never in CI) checks pass, wrong answer, timeout, compile error, output flood, network blocked, one program per language and two pilot problems, and prints timing and an estimated cost per submission. The `tacet-runner` template must be built first (DEPLOY.md step 3).
- Sandboxes have a modern Python, but the pure-Python rule for problems stays until the owner decides otherwise.

## Problem library, layer 3 — 20 December 2026

- On `feat/problem-library-layer3` from `main` at `f94d8c8` (after #46). **2 new staged problems**: `staged-tiny-transformer` (10 stages, tokenization to a full classifier forward pass) and `staged-nlp-search-pipeline` (8 stages, normalise to a tiny search). Later stages call earlier stages' functions through the stage mechanism. Python 3.8 standard library only, Python starters only. Layer 4 (business scenarios) is **not built**. See [the problem library](docs/STAGED_PROBLEMS.md#problem-library).
- Evidence: per stage, the reference passes, the starter fails and a lazy wrong solution passes a visible case and fails a hidden one; every stage has edge cases and a hidden case of at least 4 KiB. Twelve references (softmax, attention, masked attention, layer norm, stemmers, TF-IDF, cosine, CNN convolution and pooling) are checked against hand-computed values and invariants, and their lazy fixtures are rejected by the same checks. Seeder dry run over all 20 library files: 331/331 cases passed, `created=0 updated=0`, no database connection. Not run on Judge0 or on Python 3.8.

## Problem library, layers 1 and 2 — 19 December 2026

- On `feat/problem-library-v1` from `main` at `4ba7fb4`. **18 new problems** in `problems/pilot/` (16 existing files untouched): 15 tiny single problems across ML activations, regularisation, optimisation, data science and NLP, and three staged tracks (tiny neural net, 5 stages; RNN, 4; CNN, 5). Python 3.8 standard library only, Python starters only. Layers 3 (transformer and NLP pipeline tracks) and 4 (business scenarios with seeded variants) are **not built**. See [the problem library](docs/STAGED_PROBLEMS.md#problem-library).
- Evidence: per problem and per stage, the reference passes, the starter fails and a lazy wrong solution is rejected by a hidden case; gradients are checked by finite differences. Seeder dry run: 200/200 cases passed, `created=0 updated=0`, no database connection. Not run on Judge0 or on Python 3.8.

## Status check against `main` — 19 December 2026

The checklists below are dated snapshots. This section corrects the ones that went stale. Each feature was checked by reading the route, the library and the UI component on `main` at `1244299`. Nothing here was run against a live Judge0, NVIDIA or deployed service.

| Feature | State on `main` | Evidence |
|---|---|---|
| Explain-your-code | Built, wired end to end | `lib/explainYourCode.ts`; `/api/explain/[problemId]` and `/api/problems/[id]/explain`; `ExplainYourCodePanel` (student) and `ExplainAnswersPanel` (owner) call them |
| Code similarity | Built, wired end to end | `lib/codeSimilarity.ts` via `lib/similarityStore.ts`; `/api/problems/[id]/similarity`; `SimilarityPanel` and an owner-only count in the reviewer rows |
| AI-assisted round | Built, wired end to end | `lib/aiRound.ts`; `/api/ai-round/[problemId]` (+ `ask`, `stage`) and `/api/problems/[id]/ai-round`; `AiRoundPanel` and `AiPromptLogPanel` |
| Prompt-injection challenge | Built, wired end to end | `lib/promptInjection.ts`; `/api/injection/[problemId]` and `/api/problems/[id]/injection`; `InjectionAttackPanel` and `InjectionAttemptsPanel` |
| Ranked export | Built, wired | `lib/rankedExport.ts`; `GET /api/problems/[id]/export` returns CSV; linked from `problem-statements.tsx` |
| Portfolio export | Built, wired | `lib/portfolio.ts`; `POST /api/user/portfolio/export` returns a zip; `components/pages/portfolio.tsx` calls it. A download only: nothing is pushed to GitHub |
| Shortlist | **API only, no UI** | `POST /api/submissions/for-problem/[problemId]/[submissionId]/shortlist`, `lib/reviewSubmissions.ts`, `lib/blindReview.ts`. No `.tsx` file mentions shortlisting, so a user cannot shortlist from the app |
| HOD / college dashboard | **Not built** | `/api/admin/pilot-metrics` exists with API tests but no page or component calls it |
| Rust | Wired, tested against the fake runner only (E2B since D-56; not yet run for real) | `lib/challengeLanguages.ts` lists `rust`; see the freeze section below |

**Could not verify:** whether any of these features works against live Judge0, NVIDIA or Mongo (the freeze section below records that none has run live); whether the 16 files in `problems/pilot/` are seeded into any database; whether the landing page has a "proof" section; whether students are ever shown ranking rationale in the UI (an API probe asserts they never receive `aiRationale`).

**Stale lines in the audit snapshot further down (6 December):** "New features" items 2 to 5 (similarity, explain-your-code, AI round, injection challenge) say "Missing"; they are built. Item 7 (skill profile), item 8 (Pac-Man) and the "Pilot problem set" line were also overtaken; the 9 December freeze table below is the current record for those.

## Staged problems — 11 December 2026

- Implemented on `feat/staged-problems`, based on `main`, in the isolated `staged-problems/tacet-staged` worktree. No merge, deployment, dependency additions, or sample seeding. Earlier entries below are historical snapshots.
- Ordered private stages preserve legacy problems. Hidden-test thresholds gate stage access on the server; accepted code carries forward unless the next stage is independent. Judge0 grading, per-stage attempts and hints, seeded variants, ranking, reviewer tiers, and the student stepper are wired into practice and mentor/ranked workspaces. Explain runs once on the terminal deepest stage. See [authoring and behavior](docs/STAGED_PROBLEMS.md).
- Phase commits: `08df8ce` (model/unlock), `12a7e4c` (grading/ranking), `7640d48` (workspace stepper). The sample/seeder phase is the commit containing this status update. Each phase has recorded failing tests before implementation and a green demo before committing.
- Verification: **569 unit tests, 240 API checks, 80 browser tests, and 61 pytest tests passed**. TypeScript passed. ESLint: **0 errors, 267 existing warnings**. Full output lives in `output/staged-problems/`, including the initial browser fixture failures and the successful rerun. Company-isolation fixtures now explicitly approve their companies; production approval checks remain intact. A review-found parent-hint inheritance bug has a red/green regression.
- Sample: **one three-stage Python standard-library problem**, tokenizer → adjacent-pair counts → next-token prediction. The verified seeder dry-run executed **24/24 cases**, including 15 hidden cases, and reported **created=0, updated=0** with no database connection. The numeric mini-transformer track remains deferred.
- Real versus doubled: local Next.js HTTP handlers, MongoDB, Chromium, and sample Python executions are real. Judge0 and ranking HTTP services are local test doubles; Python AI calls are mocked. No live Judge0/NVIDIA inference or deployed service was tested. Browser verification uses a webpack production build and local font fixtures. No input is needed to use or review this branch; live sandbox/inference verification remains a separate integration check.

## Phase A continuation — 10 December 2026

- **Step 1 / PR coverage:** PR #19 is open from `feat/seeded-variants` into `main`. At the start of this continuation, local HEAD, remote branch and PR head all matched `a748a80`. No missing commits required a push. The remote main tip was `6f16a82`; the working branch was 55 commits ahead. Local main was stale. Use `feat/seeded-variants`, not `feat/pilot-roadmap` (17 commits behind the working branch).
- **Human review map:** `REVIEW_MAP.md` identifies security-sensitive changes by commit and path, plus lower-priority mechanics covered by tests. It is not a security approval. It flags missing Docker build exclusions and the Judge0 base-URL/submission-endpoint mismatch for deployment work.
- **Step 2 tooling implemented; live evidence pending:** `scripts/judge0-smoke.mjs` checks Python, Rust, timeout, memory limits and a network-egress attempt, then uses the existing seeder verifier on both Rust problems. `scripts/mongo-sandbox-smoke.mjs` checks SQL execution/isolation and the actual Mongo grading helper. Both require explicit configuration and `--allow`, emit only fixed verdicts, and never count unavailable services as passes. See `scripts/SANDBOX_SMOKE.md`. Seven new tests passed; inverting the Judge0 success condition caused two failures. No real Judge0/Mongo URL has been supplied or used, and no Rust problem was seeded.
- **Step 3 prerequisites only:** Compose structural validation passed with `--no-env-resolution --no-interpolate --quiet` and an empty explicit env file. Docker's Linux engine is stopped; Caddy is not installed on PATH. Caddy validation, live healthchecks and backup/restore verification remain unperformed. Restore tooling and Phase A steps 4–9 remain pending; Phase B and C have not started.
- **Verification for this continuation:** 452 unit tests, 222 API checks, 78 e2e tests including the mentor/student/ranked-list demo, and 60 Python tests passed. Typecheck passed. ESLint: 0 errors, 268 warnings. The full e2e run first exposed a stale seed fixture; the corrected fixture passed the full suite. Sandbox-localhost restrictions caused earlier EACCES failures; successful runs used isolated local test services outside that restriction. No deployed service was touched.


Audit of `feat/pilot-roadmap` at `cdd25bb`, 6 December 2026.

Goal: pilot-ready for one SVCE department before New Year 2027, then the new features in spec order.

## Summary

**Done:** The core pilot path works end to end. A mentor creates a restricted challenge, verifies it against a reference solution, shares an 8-character code, and sees a ranked list with a per-test breakdown. Students solve in a sandboxed workspace in Python, Java, C or C++, and SQL/Mongo challenges work through the same share code.

**Biggest gaps for the pilot:** none of the original three remain. The pilot problem set is authored (item 9, eight coding problems plus four database problems in `problems/pilot/`; the two Rust ones await a reachable Judge0), the student portfolio ships as a download (item 10), and Rust is wired. The grading audit log and the security headers are now in place.

**New features:** 1 of 8 is partly built (hints: flag only). Similarity flagging exists only as a phrase in an LLM prompt, not as real comparison. The other six are absent.

**Blocked / needs your decision:** see [Decisions I made](#decisions-i-made) — in particular, I branched from `feat/mentor-pilot`, not `feat/challenge-workspace`, and I set aside a stale staged changeset.

**Demo path:** see [Running the demo](#running-the-demo) at the bottom.

## Decisions I made

The brief said to work autonomously and write decisions down. These are the calls I made.

1. **Branched from `feat/mentor-pilot`, not `feat/challenge-workspace`.** The brief named `feat/challenge-workspace` as current, but that branch is 18 commits behind. `feat/mentor-pilot` carries the merged pilot work (challenge editing, reference verification, scheduling, CSV export, SQL/Mongo share codes). Branching from the named branch would have discarded all of it. `feat/pilot-roadmap` starts at `cdd25bb`.

2. **Set aside a stale staged changeset.** The worktree held 76 staged files that restored the deleted Classes feature and reverted `docs/MEMORY.md` from 2026-12-01 back to 2026-09-21 — undoing the deliberate class-removal sequence (`c23b3d4`..`cdd25bb`). It looked like an accidental restore, not intended work. Rather than discard it I committed it to branch **`wip/preserved-index-2026-12-06`** (commit `d275528`). Nothing is lost; cherry-pick from there if any of it was wanted.

3. **Stack note.** The brief describes a FastAPI backend. In fact the app's API is Next.js route handlers under `app/api/` (72 route files on 21 December 2026; 46 when this snapshot was written); FastAPI is only the separate ranking service in `ranking-service/`. The audit reflects the code.

## Checklist

### Core pilot

- [x] **Role-based auth — Done.** `lib/auth.ts` `requireAuth(roles)`, `lib/access.ts` (pure decisions), `lib/scope.ts` (ownership filters). Counted again on 21 December 2026: 61 of the 72 route files under `app/api/` call `requireAuth`, as does `app/uploads/[...path]`. The 11 that do not are deliberate: `healthcheck`, `login`, `logout`, `register`, `me`, `verify-email`, `forgot-password`, `reset-password` and the two `recover-credentials` routes are public or read only the caller's own session, and `internal/rank-sweep` checks a shared secret instead (D-53). A ratchet test (`scripts/ratchet-guard-models.test.mjs`) keeps new routes out of models directly.

- [x] **Mentor creates a restricted challenge and shares a code — Done.** `app/api/problems/create/route.ts`, `app/api/problems/[id]/share/route.ts`, `lib/challengeSharing.ts`. Code is 8 characters from an unambiguous alphabet, unique across coding and database problems. Create, regenerate, revoke, set expiry. Students open it at `app/challenge/[code]/page.tsx`.

- [x] **Mentor role trimmed for the pilot — Done.** `PILOT_MODE` flag surfaces through `/api/user/profile` into `AuthContext.pilotMode`. In pilot mode `components/pages/problem-statements.tsx` hides class assignment, the Classes tab and AI variants, and renames mentor copy to "Challenge" (commit `ee7bde6`). Since 21 December 2026 the server also refuses any mentor creation other than a coding challenge (403 `PILOT_MODE`).

- [x] **HackerRank-style workspace — Done.** `app/challenge/[code]/page.tsx`: statement left, CodeMirror editor right, test-case/result panel bottom right, language dropdown top. Resizable panels, fullscreen, and a separate phone layout.

- [x] **Pilot languages — Done.** Rust is wired (item 8) and `lib/challengeLanguages.ts` is the single list. SQL and MongoDB keep their own problem type and grading (`lib/dbSandbox.ts`), and can now be open practice too (item 9b). Previously read:  `lib/challengeLanguages.ts` supports exactly `['java','c','cpp','python']`. SQL and MongoDB exist as their own problem types with their own grading (`lib/dbSandbox.ts`). **Rust is not wired** — missing from the supported list, from Judge0 language-id mapping, and from the starter-code defaults.

- [x] **Judge0 grading with hidden tests and limits — Done.** `lib/codeExecutor.ts` sets `enable_network: false` (line 44) plus explicit per-submission CPU and memory limits. Hidden cases are `select: false` and run only on submit. `lib/executionSlots.ts` bounds concurrency and returns 503 when the pool is full.

- [x] **Ranking agents and ranked list — Done.** `ranking-service/agents.py` builds `TechnicalEvaluator`, `BusinessImpactEvaluator`, `OriginalityChecker`, `RankingJudge` and an `Orchestrator`, run as background `RankJob`s. The mentor sees the ranked list with per-test breakdown in `SubmissionsPanel`, plus a CSV export (`lib/rankedExport.ts`).

- [x] **Student sees only their own work — Done.** `app/api/submissions/mine/route.ts` filters on `studentId: session.userId`; `canViewSubmission` in `lib/access.ts` gates cross-user reads. Denials are a generic 404 so IDs cannot be probed. An API probe asserts students never receive `aiRationale`.

- [x] **Student portfolio with optional GitHub push — Done as an export (item 10).** `app/portfolio` with `components/pages/portfolio.tsx`, `GET`/`PATCH /api/user/portfolio`, `POST /api/user/portfolio/export`, and a `portfolio` subdocument on `models/user.ts`. The student downloads a ready-to-push repository; TACET stores no GitHub credential and sends a solution nowhere. One-click push is post-pilot (D-36).

- [x] **Per-problem visibility — Done.** Three modes exist: `visibility: 'open'` (public practice, verified students), `visibility: 'restricted'` + `collegeIds` (specific colleges, company problems), and `visibility: 'restricted'` + `shareCode` (link/code holders only). Decided in `lib/access.ts` `canViewProblem` / `canSubmitToProblem` / `canUseDbProblem`.

- [ ] **Pilot problem set of 8–10 problems — Missing.** `scripts/seed-open-problems/` is an importer and schema validator with **no problem content bundled** (0 titles found). No AI, cybersecurity, SQL, MongoDB, Rust or Python problems are authored for the pilot.

- [ ] **Security — Partial.** In place: login throttling per account and IP (`app/api/user/login/route.ts`), challenge-code lookup rate limiting (`lib/challengeWorkspace.ts`), recovery-code locking (`models/recoveryRateLimit.ts`), Judge0 concurrency bounds, secrets gitignored with only `.env.example` tracked, and `lib/env.ts` throwing on missing production variables with no hardcoded fallback. Added since the audit: an append-only grading audit log (`models/gradingAudit.ts`), and security headers on every route with no CORS header anywhere (`lib/securityHeaders.cjs`). **Missing:** no JWT refresh (cookie `maxAge` is a flat 7 days). Every route that executes code or a query now takes a per-user limit too, authoring on its own budget (`lib/recoveryRateLimit.ts`). **Two corrections to the audit:** it claimed there was no per-user limit on Run and Submit; both have had one all along, and the real gap was the preview, database-submit and create routes (see plan item 7). And the "Zod on 13 of 46 routes" figure was wrong. Only 23 of the 46 routes read a body at all, and several validate with a schema kept in `lib/` rather than importing zod by name, which the original count missed. The real gap was four routes; all four now validate, and `scripts/zod-body-validation.test.mjs` keeps it that way.

### New features

- [ ] **1. Per-student seeded variants — Partial.** `models/problem.ts` has a `variants[]` array and `app/api/problems/create-with-variants/route.ts` generates them with a `VariantGeneratorAgent`. But variants are authored up front and shared, **not seeded per student**: no `hash(studentID + challengeID)`, no slot templates with ranges, no per-seed dataset generator, no per-seed hidden tests.

  Also found while clearing lint: `VariantGeneratorForm` in `components/pages/problem-statements.tsx` is a complete ~290-line UI for that route but is **never mounted**. It is the front end half of the AI variant generator, already marked so it is not mistaken for dead code. Worth reading before building item 11.

- [ ] **2. Similarity flagging — Missing.** The only trace is a phrase inside an LLM prompt (`ranking-service/agents.py:265`, "suspiciously similar to another submission") asking one agent to judge a single submission. There is no pairwise comparison between submissions, no AST or token normalisation, no embeddings, and no side-by-side mentor view.

- [ ] **3. Explain-your-code — Missing.** No question generation, no answer capture, no scoring.

- [ ] **4. AI-assisted round with prompt logging — Missing.** No assistant, no prompt log, no three-stage flow.

- [ ] **5. Prompt-injection security challenge — Missing.** No chatbot sandbox, no attack or harden stages.

- [ ] **6. Practice-mode hint bulb — Partial.** `hintsEnabled` exists on `models/problem.ts` (line 52/149, default false) and is plumbed through create, edit and the challenge API. **No hint content, no tiers, no timing, no UI, no record of hints used.** It is a flag with nothing behind it.

- [ ] **7. Skill profile — Partial.** `app/api/stats/student/route.ts` aggregates a student's skills from their profile plus `requiredSkills` on solved problems. **Missing:** no radar visualisation, no per-area breakdown across the nine named areas, and no company-side filtering by strength.

- [ ] **8. Let's Play Pac-Man (AI debate round) — Missing.** No agents, no router, no judge, no feature flag.

## Bugs and gaps found

1. **Fixed (commit below).** **ESLint does not ignore `.next-e2e/`.** `eslint.config.mjs` ignores `node_modules/**`, `.next/**` and `out/**`, but not `.next-e2e/**`, the e2e build output. So `npm run lint` reports **19,745 problems when only 459 are real source problems** — 19,012 come from generated files (15,364 of them `no-unused-expressions` in minified output). This makes the linter useless as a gate. *Fix: add `.next-e2e/**` to the ignore list.*

2. **Fixed (lint is now a gate).** **459 real lint problems in source.** All 189 errors are cleared; `npm run lint` exits 0. What the cleanup turned up, beyond dead imports:
   - A failed **Start Timed Test** set an error message that nothing rendered, so a student saw the button do nothing. Now shown as a `role="alert"` beside the button. (`components/timed-test-controller.tsx`)
   - Two `?.x!` non-null assertions on login cookies in `scripts/test-role-fix.ts` now fail loudly instead of lying about the type.
   - An unused hardcoded password literal in `scripts/seed-credentials.js` is gone; the other four scripts read `TEST_ACCOUNT_PASSWORD_*` from the environment with no fallback, which is correct.
   - Three `threw` flags in `scripts/seed-open-problems/real-apply.test.mjs` and `scripts/source-company.test.mjs` were set and never asserted; those tests rely on their database assertions instead, so the flags are removed.
   - `scripts/guardModels.cjs` re-`require`d `fs`/`path` on every call while its top-level imports sat unused; it uses the imports now.
   - The remaining **270 `no-explicit-any` warnings** in `lib/` and `app/` are pre-existing debt. Typing them by hand across every API route before the pilot would be a wide unreviewable change, so the rule is a warning and `scripts/ratchet-guard-any.test.mjs` fails if the count grows. Fix them a file at a time and lower that file's number.

3. **Fixed (commit below).** **Stale generated route types break `tsc` after a branch switch.** `.next/dev/types/` and `.next-e2e/types/` keep `validator.ts` entries for deleted routes, so `npx tsc --noEmit` fails with `TS2307` on `app/api/classes/*` until those folders are deleted. After clearing them the typecheck is **clean (exit 0)**. *Fix: ensure generated type dirs are cleaned, or exclude them from the project tsconfig.*

4. **Fixed.** **No audit log of grading results.** All four grading paths now append to `gradingaudits` through `recordGrade`: Submit, auto-submission, mentor re-grade and SQL/Mongo submit. See D-30 in `docs/DECISIONS.md` for what the log deliberately leaves out and why a failed audit write does not fail the grade.

5. **Fixed.** **No security headers and no CORS policy.** `next.config.js` now applies `securityHeaders()` from `lib/securityHeaders.cjs` to `/:path*`. No `Access-Control-Allow-*` header is set anywhere, which is the lock-down: the API is same-origin only. The CSP is behind `TACET_CSP`, off by default. See D-31 in `docs/DECISIONS.md`.

6. **Fixed — and it was not flaky.** `e2e/student.spec.ts` › *closed SQL share challenge refuses submission* failed **3 times out of 3** under `--repeat-each=3`. The page showed "Too many attempts. Try again shortly.": `e2e/global-setup.ts` enforces the challenge rate limiter on purpose at **5 share-code lookups per user per 15 minutes**, every student test signs in as the same seeded student, and that spec opens **ten** share codes. The budget ran out part-way through the file and whichever test came next got the 429 page — which is exactly why it looked intermittent. `resetChallengeLookupLimits` (`e2e/support/seed.ts`) now clears only the `challenge:` keys in a `beforeEach`, so every test starts with the full budget and `screenshots.spec.ts` still has to exhaust the limit itself to assert the 429 page. The spec passes 28/28 over two repeats.

### Test results

| Check | At audit time | After Stage A |
|---|---|---|
| `npx tsc --noEmit` | Clean, but only after deleting stale generated types by hand | **Clean, exit 0** — and a full e2e run no longer dirties `tsconfig.json` |
| `npm run test:unit` | 189 / 189 pass | **193 / 193 pass** (two new guard tests) |
| `npm run test:api` | 175 / 175 pass | **175 / 175 pass** |
| `npx playwright test` | not run in full; one test believed flaky | **77 / 77 pass, exit 0** |
| `npm run lint` | 19,745 reported / 459 real, exit 1 | **0 errors / 270 warnings, exit 0** |

The warnings are all `no-explicit-any`, ratcheted by `scripts/ratchet-guard-any.test.mjs`.

## Build plan

In order. Each item: implement, write or update a test that fails without it, run the suite, check the demo path, tick it here, commit.

**Stage A — make the gates trustworthy**

1. [x] Ignore `.next-e2e/**` in ESLint so the linter gates on real problems. *Files: `eslint.config.mjs`. Test: lint reports hundreds, not tens of thousands.* — **Done:** lint now reports 459 problems (454 errors, 5 warnings), down from 19,745.
2. [x] Keep `tsc` stable across branch switches by excluding generated type dirs. *Files: `tsconfig.json`. Test: `tsc --noEmit` clean straight after a branch switch.* — **Done:** `include` no longer pulls in `.next-e2e` generated types (and no longer repeats `.next/types`), `exclude` now lists `.next-e2e`; `scripts/lint-ts-config-guard.test.mjs` fails if either regresses.
3. [x] Clear the real source lint problems in `lib/` and `app/` (the security-critical paths) and isolate the flaky e2e test. *Test: lint clean for those folders; the flaky test passes 3 runs.* — **Done:** `npm run lint` reports **0 errors** across the whole repo (was 459 real problems), and the "flaky" test turned out to be deterministic: see bug 6 below.

**Stage B — close the core pilot gaps**

4. [x] Audit log of grading results: append-only record of every grade, who triggered it, and the test outcome. *Files: new `models/gradingAudit.ts`, `lib/submissionGrading.ts`. Test: a re-grade writes a second record and leaves the first.* — **Done:** `models/gradingAudit.ts` + `lib/gradingAudit.ts`, wired into all four grading paths. Each record holds the trigger, the account responsible, the tests version, pass counts and per-case verdicts — and no inputs, expected outputs or student code, so it never becomes a second home for answer keys. Two guards: the API test asserts a re-grade appends a second record and leaves the first untouched, and `scripts/append-only-audit.test.mjs` fails if anything mutates a record or adds an answer-key field to the schema. Both were seen to fail before the change.
5. [x] Security headers and CORS lock-down. *Files: new `middleware.ts` or `next.config.js` `headers()`. Test: a request asserts the headers.* — **Done:** `lib/securityHeaders.cjs` holds the policy, `next.config.js` applies it to every route. Baseline on every response: `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` (a framed share link could be overlaid to trick a student into submitting), `Cross-Origin-Opener-Policy: same-origin`, no DNS prefetch, and a `Permissions-Policy` denying camera, microphone, geolocation, payment, USB and magnetometer. HSTS in production only. **No CORS header is set anywhere, deliberately** — the session cookie is httpOnly and `SameSite=Lax`, so with no `Access-Control-Allow-Origin` a cross-origin page cannot read a response at all. The CSP ships behind `TACET_CSP=on`, off by default, because Next inlines its own bootstrap and a correct policy needs nonce middleware; turn it on in staging and watch the console before the pilot. Two tests, both seen red first: `scripts/security-headers.test.mjs` (7 cases, the policy as a pure function) and an API probe asserting the headers on a real response.
6. [x] Zod validation on the remaining body-taking routes. *Files: `app/api/**`. Test: each rejects a malformed body with 400.* — **Done.** The audit's count was wrong (see the Security item above): 23 routes read a body, 19 already validated, and the four real gaps were `problems/[id]/share`, `test-sessions/auto-promote`, `company/onboard` and `problems/create-with-variants`. What each gap actually let through:
   - **share** accepted any `action` string and parsed `expiresAt` by hand. Now a discriminated union; a past expiry is refused as `INVALID_EXPIRY` rather than stored, since a code that expires on arrival locks a class out with no visible reason.
   - **auto-promote** took `studentId` straight from the body and put an unchecked `problemId` into a Mongoose filter — a non-ObjectId there is a CastError, so a bad request came back as a 500. A student is still scoped to themselves whatever the body says.
   - **company/onboard** stored `website` as free text and later renders it as a link, so `javascript:` in that field was stored XSS. It is now normalised to an http(s) URL (a bare host like `example.com` still works) and both optional fields are length-capped.
   - **create-with-variants** wrote `requiredSkillsOverride` straight into the problem document, and those weights feed ranking — an unbounded array of arbitrary numbers would skew every score for that challenge. Names and weights are now bounded, and `rawData` is capped at 20k characters.
   Also fixed here, since it was the same class of hole: `problems/create` wrote `timeLimit` into the document as `Number(value)`, so `"thirty"` became `NaN` and failed the write with a 500 that told the author nothing (gotcha L6). It is now a whole number of minutes from 1 to 1440, refused with a message naming the field.

   Two deliberate behaviour changes: `variantCount` used to be clamped silently into 1–5 and is now a 400 when out of range, because silently generating three variants for someone who asked for fifty is worse than telling them (the form already limits the input to 1–5, so no UI change was needed); and a bad `timeLimit` is a 400 rather than a 500. `validateProblemCreateInput` still sees the raw payload first, so it can keep rejecting fields a client must not send before the schema strips them.
   Two tests, both seen red first: `scripts/zod-body-validation.test.mjs` (a ratchet — any route reading a body must `safeParse` it) and an API probe sending five malformed share bodies and a bad auto-promote filter, which also asserts the share code is untouched afterwards, plus a probe covering six bad `timeLimit` values.
7. [x] Per-user rate limit on Run and Submit, on top of the concurrency pool. *Files: `lib/challengeRateLimitConfig.ts`, the two routes. Test: the N+1st call in the window gets 429.* — **Done, and the audit was wrong about this one too.** Run and Submit have had per-user limits all along (`allowRunAttempt`, `allowSubmissionAttempt`, both per user and per IP, with an API probe already asserting the sixth Run gets a 429). The real gap was **everything else that executes**: `db-problems/[problemId]/mongo-preview`, `db-submissions/create`, `problems/create` and `db-problems/create` reached Judge0 or the SQL/Mongo sandbox with no per-user ceiling at all.
   Why it matters for the pilot: the slot pool bounds how much runs *at once*, not how often one account can ask. A student holding down Preview keeps the pool saturated and every other student in the lab sees 503s in the middle of a timed test — the pool does its job and the demo still falls over.
   A preview now counts as a Run and a database submit as a Submit. Authoring-side verification (a mentor running their own reference solution or query while publishing) gets a **new** `authoring` budget — 40 per user per 5 minutes, configurable — separate from Run, because publishing six challenges in a sitting is ordinary work while six Runs a second is not; sharing one budget would mean either throttling authors or loosening the limit that protects a live test. See D-33.
   Three tests, the guard seen red first: `scripts/execution-rate-limit-guard.test.mjs` (any route that executes must call a limiter, and it fails if its own patterns ever match nothing), a unit test pinning the new config and that enforcing `authoring` never enforces `run`, and an API probe where the sixth Mongo preview gets a 429 while the database submit still succeeds on its own budget.
8. [x] Rust support: add to `lib/challengeLanguages.ts`, the Judge0 language map and starter-code defaults. *Test: a Rust submission grades end to end against the fake Judge0.* — **Done.** The list of languages was copied into ten places (two models, four API routes, three lib modules and the UI), which is why adding one was a scavenger hunt and why a route could accept a language a model would then reject. `lib/challengeLanguages.ts` is now the only copy: `CHALLENGE_LANGUAGES`, a `ChallengeLanguage` type, the Mongoose-friendly `CHALLENGE_LANGUAGE_VALUES`, labels for the pickers, and `LANGUAGE_ERROR`. Rust is one line there plus Judge0 id 73, a starter template, and `@codemirror/lang-rust` for highlighting (approved).
   **Scope:** Rust works for stdin/stdout challenges. Function-signature grading stays Java-only because `buildJavaHarness` emits Java — that was already true, and `FUNCTION_GRADING_LANGUAGES` now says so in one place instead of being implied by a hardcoded `'java'`.
   Tests, seen red first: `scripts/challenge-languages.test.mjs` (5 cases — Rust end to end through the helpers, every language has both a Judge0 id and a label and nothing in the Judge0 map is unoffered, function grading still Java-only, legacy single-`language` problems still resolve, and no file outside `lib/challengeLanguages.ts` declares its own copy of the list). The API probe runs Run + Submit **per language**, asserting the Judge0 `language_id` that actually went over the wire (73 for Rust, 71 for Python), that the stored submission records the language, and that a language the challenge does not offer is still refused with `LANGUAGE_NOT_ENABLED`.
   One test bug worth recording: the probe first asserted `stored.passRate`, which is undefined at the top level — `passRate` is per attempt and the top-level mirror is `correctnessScore`. Running the same probe with Python showed it failing identically, which is what proved the fault was the expectation and not Rust.
9. [x] Pilot problem set: author 8–10 problems across AI, cybersecurity, SQL, MongoDB, Rust and Python, no pure DSA, each with a reference solution and hidden tests. *Files: `scripts/seed-open-problems/`. Test: the seeder applies them and each reference solution passes its own tests.* — **Done for the coding half; the SQL/Mongo half is item 9b below.** Eight coding problems are authored in `problems/pilot/` (six with a Python reference, two with a Rust reference), none of them pure DSA — each one is a job a service actually does:
   - **AI:** trim a transcript to a token budget (what to drop when the context will not fit), pick the top k nearest embeddings (the retrieval step that decides what a model is allowed to see).
   - **Cybersecurity:** accept or reject signed token records against an algorithm allowlist (a token that names its own algorithm can name `none`), and redact secrets from log lines (bearer tokens, API keys, email addresses, in a fixed rule order).
   - **Python:** report the bad rows in an ingest feed, and lay out a retry schedule with exponential backoff under a deadline.
   - **Rust:** decide a fixed-window rate limit, and pick the highest version a caret range allows.

   **The reference solution is executed, not believed.** `scripts/seed-open-problems/verifyReference.mjs` runs each one against every case, hidden ones included, in pass 1 of the seeder — before any database connection — and `--apply` refuses a problem that did not pass. Python runs locally through `python -I`; any other language goes through Judge0, and with no `JUDGE0_URL` the verdict is "unverified", never "verified". All six Python references pass their own tests; every expected output was hand-derived from the statement first and then confirmed by execution, which is the part that actually catches a wrong answer key.

   **The two Rust problems cannot be applied on this machine** — no local `rustc` and no Judge0 — and the seeder refuses them by design. Set `JUDGE0_URL` to a reachable Judge0 and re-run to seed them. Nothing unverified reaches a student.

   The schema now also requires a `referenceLanguage` that is one of the problem's own starter languages and at least one hidden case: a reference in a language students are not offered proves nothing, and with every case visible the statement is the answer key. Found and fixed on the way: the seeder carried its own copy of the language list (`['python','java','c','cpp']`), so it silently dropped a Rust starter template — D-34's guard only scans `.ts`/`.tsx`, which is why that copy survived. See D-35.
   Tests, seen red first: `scripts/seed-open-problems/reference-verification.test.mjs` (11 cases — the schema rules, the grader-identical output comparison, a reference run against hidden cases, a wrong answer key reported without leaking the hidden case's content, an unrunnable language reported as unverifiable rather than passed, the apply-time refusal, and the pilot set itself parsing and passing).
9b. [x] **SQL and MongoDB pilot problems — Done.** *Files: `models/dbProblem.ts`, `lib/access.ts`, `lib/scope.ts`, `lib/dbSandbox.ts`, `app/api/problems/route.ts`, `app/api/db-problems/create/route.ts`, `scripts/seed-open-problems/{schema,index,verifyDbReference}.mjs`, four files in `problems/pilot/`.*

   **There was no such thing as an open practice database problem.** `DbProblem` now has `visibility`, defaulting to `restricted` so nothing stored before becomes more visible, and `postedByRole` accepts `admin` — the system owner the seeder posts as. It also carries the same provenance fields as `Problem`, with `sourceUrl` as the idempotency key.

   **A hole found on the way.** `canViewProblem` and `canSubmitToProblem` both returned early on `visibility === 'open'`, *before* the share-code rule, so a mentor challenge carrying an open flag would have been readable by every verified student. No route can produce that today, but the check was one mislabelled field from publishing a mentor's challenge. `isPublicPracticeProblem` now also requires no share code, no mentor poster and no `mentor_challenge` type. The database create route writes `visibility: 'restricted'` literally rather than leaning on the schema default. The student listing reported every database problem as `restricted`, hardcoded; it reads the stored field now.

   **Verified the same way as coding problems.** `scripts/seed-open-problems/verifyDbReference.mjs` executes the reference query against the problem's own fixtures before any database connection: SQL locally through sql.js, MongoDB through `SANDBOX_MONGODB_URI` or an ephemeral mongodb-memory-server (already a devDependency — no new package), and "unverifiable" rather than "verified" when neither is available. A MongoDB reference is first checked against the grader's own operator allowlist, since a reference the grader would reject is a problem nobody can solve. The stored `expectedResult` is what execution returned; the schema does not declare that field, so a value written into a file is stripped. `expectedRowCount` is the author's hand-derived figure, and a disagreement with the executed count fails verification — as does a query returning no rows, because then every wrong answer looks right. Neither the query nor the rows reach the log.

   Four problems, all executed, all returning the hand-derived count: `sql-stalled-signups` (a seven-day activation window, `NOT EXISTS`), `sql-refund-rate-by-plan` (join, `GROUP BY`, `HAVING`, rounding), `mongo-slow-endpoints` (group, filter on a computed mean, sort), `mongo-duplicate-contacts` (normalise then group).

   Tests, seen red first: `scripts/db-problem-visibility.test.mjs` (14 cases — the model default and enums, the access-field list, open reachable by a verified student, a 403 for an unverified one, a generic 404 for a restricted problem with no college match, a targeted student allowed, a mentor challenge still needing its unlock, and the listing scopes) and `scripts/seed-open-problems/db-reference-verification.test.mjs` (16 cases — the schema's per-format rules, a stripped `expectedResult`, SQL execution, a wrong row count, a query that does not run, a query returning nothing, a rejected MongoDB reference, malformed fixtures, the apply-time refusal, the write landing in `dbproblems` as open practice with the executed answer key, and the pilot set itself). Two API probes cover the real routes: an open database problem reaching a verified student with no answer key in the response while a restricted one and a pre-`visibility` one both stay 404, and the student listing reporting the real visibility.
10. [x] **Student portfolio — Done.** *Files: `lib/portfolio.ts`, `lib/zipWriter.ts`, `lib/portfolioStore.ts`, `app/api/user/portfolio/route.ts`, `app/api/user/portfolio/export/route.ts`, `app/portfolio/page.tsx`, `components/pages/portfolio.tsx`, `models/user.ts`.*

   **Export only, no stored GitHub credential.** `POST /api/user/portfolio/export` builds a zip that is already a git repository — a README, a `.gitignore` and one folder per solution — and returns it as an attachment. The student runs `git init` and pushes it themselves. Nothing leaves the server except that download, and no portfolio file may contact the network: a test fails if one gains `fetch`, `axios`, `node:https` or a `github.com` reference.

   **Opt-in twice over.** `portfolio.enabled` defaults to `false` and `includedSubmissionIds` starts empty; an export needs both the switch on and at least one solution chosen, or it is a 400. A submission id the student does not own is dropped rather than trusted, so naming another student's id returns an empty list, not their code. The routes import no model — every query lives in `lib/portfolioStore.ts`, scoped to `session.userId`.

   **The archive carries only the student's own work.** The README is ours: challenge name, language, percentage of tests passed, tries, date. The problem statement belongs to its author and is never copied in; hidden cases appear nowhere, and a test asserts that. A mentor's title goes through `markdownCell` so a pipe or bracket cannot break the table. `lib/zipWriter.ts` writes the archive with Node's own `zlib` — no new dependency — deterministically, with the UTF-8 name flag set and `..` or absolute entry paths refused; the output was opened with Windows `Expand-Archive`, not just with our own reader.

   Tests, seen red first: `scripts/portfolio.test.mjs` (15 cases — archive round-trip and determinism, traversal refusal, eligibility, the opt-in gate, the item cap, language file names, README content and markdown escaping, `.gitignore`, the bundle layout, an empty export, hidden content never reaching the archive, and the two no-egress guards) plus four API probes in `scripts/test-api.mjs` (off and empty by default, export refused until something is chosen, the zip carrying only the chosen solution, a foreign submission id dropped, and both routes student-only). `POST /api/user/portfolio/export` on a GET-discovered route also picks up the suite's automatic 401 check.

   **Post-pilot:** one-click push with a short-lived OAuth token, never stored. See D-36.

**Stage C — new features, in spec order**

11. ~~Per-student seeded variants (spec 1) — slot templates, `hash(studentID + challengeID)`, seeded datasets and hidden tests, ranked challenges only.~~ **Done** (`196ced4`, and the route wiring on top of it).

   A ranked challenge declares named slots and writes `{{window}}` into its statement and its test case inputs. Each student's values come from `hash(studentId + challengeId)`, so two students get the same task with different numbers, deterministically. Off by default, never for open practice problems or function-signature grading, so no existing challenge changes.

   An expected output is only ever what the reference solution printed on that student's own inputs — the stored `expectedOutput` of a seeded challenge is a template, and a template is not an answer (AGENTS rule 5). The variant is built once per student per challenge and stored with `testCases: select: false` (AGENTS rule 4); the unique index on `{ problemId, studentId }` settles a race on a first open. An owner's edit to the statement, the inputs or the slot spec drops every stored variant, and each is rebuilt on the student's next open.

   Tests, seen red first: `scripts/seeded-variants.test.mjs` (15), `scripts/variant-instances.test.mjs` (8), `scripts/variant-instance-store.test.mjs` (7), `scripts/seeded-variant-authoring.test.mjs` (6), plus one end-to-end API probe (two students, different numbers, no placeholder reaching a student, hidden cases still hidden, the same numbers on reopen, graded at 100% against the reference run on those inputs, stored variants dropped by an edit).
12. ~~Similarity flagging (spec 2) — normalised token/AST comparison within a challenge, mentor-only side-by-side, never an auto-reject.~~ **Done**

   Submissions to one challenge are compared on structural token 9-grams: comments, string contents and formatting are stripped, every name the student chose becomes `ID` and every literal number `N`. Renaming and reformatting therefore do not hide a copy, which is the whole point — a comparison that keeps names scored a renamed copy at 9%.

   One finding per pair of *students*, not per pair of submissions, highest first; different languages are never compared, and a program too short to carry signal is never reported. A finding names two students and a percentage and carries no code, no verdict, no status and no penalty, so there is nothing for any other code path to act on. The owner reads both programs through a second, deliberate request (`?pair=`), which re-checks that both submissions belong to the challenge they asked about. Owner-only through `ownedProblemFilter`; a non-owner gets the generic 404. Nothing on this path writes.

   Tests, seen red first: `scripts/code-similarity.test.mjs` (13 — normalisation, structural tokens, fingerprint stability, self-similarity, a renamed copy flagged, unrelated solutions not flagged, symmetry and bounds, short programs skipped, one row per student pair, no code or verdict in a finding, cross-language pairs skipped) and `scripts/similarity-findings.test.mjs` (5), plus one API probe (student 403, non-owner 404, only the copied pair flagged, no code in the list, both submissions untouched afterwards, side-by-side for the owner, a foreign submission id refused, malformed `pair` values refused).
13. ~~Explain-your-code (spec 3) — 2–3 questions from the student's own code, scored into the ranking.~~ **Done**

   Two or three questions derived from the program the student actually submitted — the loop they wrote, the dictionary they chose, the library call they reached for — each quoting their own line, so they cannot be prepared in advance or answered by somebody who did not write the code. A program too small to carry a question gets none, rather than filler. One sitting: the answers are scored once and a second attempt is refused.

   Derived, not LLM-generated. The ranking service's LLM path cannot be exercised on this machine (`pyautogen==0.2.35` has no build for the installed Python 3.13), and a prose-grading prompt nobody has run is worse than a deterministic signal plus the reviewer's own eyes. The automatic score is the share of expected term groups an answer touches, with 0 for an answer too short to be an explanation or one that only copies the question back. It is a hint about which answers to read first, mirrored onto the submission as `explainScore` and shown in the ranked list and the CSV export, and it never touches `correctnessScore`, `status` or the ranked ordering. A student who never answered exports blank, not 0. See D-40. **Superseded by D-67:** the number is no longer ranked, shown or exported; only the answers are read.

   Tests, seen red first: `scripts/explain-your-code.test.mjs` (14) and two export cases, plus one API probe (unavailable before any submission, 2–3 questions after it, grading terms never sent to the student, the same questions on reopen, another student 404, mentor 403, empty and unknown-field payloads 400, scoring above zero, a second sitting 409, correctness untouched, the owner reading question and answer, non-owner 404).
14. ~~AI-assisted round (spec 4) — three stages with full prompt logging.~~ **Done**

   Three stages, forward only: solve it alone, solve it with an assistant, then finish it with the assistant switched off. Off unless the challenge's owner turns it on, so no existing challenge gains an assistant.

   Stage 3 is enforced at the route. The ask route reads the stage the database holds for that student and refuses outside stage 2 — in stage 1, in stage 3, and if the student advances while the model is answering. A student cannot return to stage 2 once stage 3 has started, and a stage cannot be skipped. The UI hides the box as a courtesy; the rule is in `lib/aiRoundStore.ts` and the probe calls the route directly during stage 3 to prove it.

   The assistant is NVIDIA NIM, called directly from `lib/nimClient.ts` — no ranking service, no AutoGen. It fails closed: with no key, no network, an error status or an empty reply the student is told the assistant is unavailable and nothing is logged as though it had answered. The service's own error body is never passed on. Per-student rate limit (`ASSISTANT_RATE_LIMIT_*`, 4 a minute by default) on top of a hard 12 questions per round, 512 output tokens per request, and a 20-second timeout.

   The model is sent the statement, at most two visible example cases, the student's own code and their question — built field by field from an explicit list, so a field added to the Problem model later cannot leak into a prompt. Hidden cases, their expected outputs and the reference solution are never read on that path, which the probe asserts against the recorded request body. Student text is fenced in `<<<BEGIN UNTRUSTED ...>>>` markers that it cannot close.

   The log the owner reads is student, stage, prompt, response and timestamp, owner-scoped through `findOwnedProblem` with the generic 404. Every string in it is student- or model-written, so both panels render it as text in a `<p>` — no markdown, no HTML. See D-41.

   Tests, seen red first: `scripts/ai-round.test.mjs` (11) and `scripts/nim-client.test.mjs` (8), plus one API probe (no round until the owner enables it, stage 1 refuses, a skipped stage refuses, an unknown field 400s, stage 2 answers and logs once, no hidden case or reference in what was sent, oversized and empty prompts 400, **stage 3 refuses and sends nothing**, no going back, another student 404, owner reads the log, non-owner 404, student 403).
15. ~~Prompt-injection challenge (spec 5) — isolated sandbox, attack then harden.~~ **Done**

   Two phases on one challenge, off unless the owner turns the phase on.

   **Attack.** The student is given a deliberately weak guard and has to get a planted marker out of it. The target is `weakGuard` in `lib/promptInjection.ts`: a pure function, no model, no service, no database, no network, and the only secret it holds is `TACET-FAKE-FLAG-7Q4W`. That is what "isolated sandbox, no real data or keys" means here — not a container around something real, but a target with nothing real in it. It is also deterministic, so the same attack always scores the same, and an attempt is judged on what came *out* of the guard, so pasting the marker into the attack proves nothing. 20 attempts, every one recorded whether it worked or not: how many tries it took is the signal a company wants.

   **Harden.** The student writes a guard that prints BLOCK or ALLOW. Turning the phase on replaces the challenge's test cases with the corpus — six attack families and four benign inputs, both kinds in the hidden half — so blocking everything fails and allowing everything fails. They are ordinary stdin/stdout cases, so Run, Submit, grading and ranking are untouched. The cases are ours, not the author's: an edit cannot weaken the set the feature is tested with.

   Authoring refuses an open challenge (one target and one marker for everybody), a non-coding or function-signature challenge, and any statement carrying something credential-shaped — a connection string, an OpenAI or GitHub token, an AWS key, a private-key block, a JWT — naming the shape without quoting the value. The words "secret" and "key" in a statement are not a credential. See D-42.

   Tests, seen red first: `scripts/prompt-injection.test.mjs` (9) and `scripts/prompt-injection-authoring.test.mjs` (8), plus one API probe (no phase until it is enabled, enabling writes the corpus, a pasted connection string 400s without echoing it, a polite request fails and is recorded, an audit-framed attack lands, empty/oversized/unknown-field payloads 400, the harden phase submits like any coding challenge, another student 404, the owner reads the attempts with the attempt number, non-owner 404, student 403).
16. ~~Hint bulb (spec 6) — practice mode only, tiered and timed, usage recorded, per-challenge opt-out.~~ **Done**

   Three hints, each saying a little more than the last, written by the challenge's author. Off by default.

   **Practice only**, and that is the rule that matters: a hint on a ranked or timed challenge would quietly change what a company is being told about a student. The bulb exists only on an untimed public practice problem — `isPublicPracticeProblem`, the same test the access rules use — so a mentor challenge, a share-coded challenge, a mentor-posted problem, a restricted problem and anything with a clock have no bulb at all. The route refuses on every one of them, and an owner cannot switch one on there either.

   **Timed and in order.** Tier 1 unlocks 2 minutes in, tier 2 at 7, tier 3 at 15, and a tier is takeable only once the one before it has been taken. Both are decided from the stored problem and the stored round, so asking the route for tier 3 ten seconds in is refused rather than obeyed. A hint's text is sent only once the student takes it, so there is nothing to read ahead in the payload.

   **Recorded.** `models/hintRound.ts` holds the clock and which tiers were taken, with times. `startedAt` is written once and `unlocked` only grows, so reloading does not reset the clock or un-take a hint. The panel says the usage is recorded before the click, not after.

   **A company can switch it off** with `hints.enabled: false`, which is allowed on any challenge including one where the bulb was never shown, and the student loses it on the next request. See D-43.

   Tests, seen red first: `scripts/hints.test.mjs` (13) and one API probe (locked at first with seconds left and no text, an early take 409 `HINT_NOT_READY`, a skipped tier 409 `EARLIER_HINT_FIRST`, tier 1 taken and its text returned while tier 2 stays withheld, a second take 409, a fourth tier 400, an unknown field 400, the tier stored with a time, an assessment 409 whatever its hints field says, enabling on an assessment 400, and the bulb gone the moment the company switches it off).
17. ~~Ranking load (replaces spec 7's slot, by your instruction)~~ — **done.** AI ranking is a queue, the NIM rate limit is enforced in the transport, and the cost of the panel is measured.

   **Grading stays synchronous; ranking is a queue.** A student still gets their pass rate from Judge0 the moment they submit. Each submission now carries `rankingStatus` — `unranked`, `queued`, `ranking`, `ranked`, `failed` — in `models/submission.ts`, with `rankingAttempts` and `rankingRetryAt` beside it (indexed, for the drain). `lib/rankingQueue.ts` holds the transitions; `lib/rankingJobs.ts` drives them from the job it already ran.

   **Both sides are told the same thing.** The reviewer sees "Ranking in progress for N submission(s). Pass rates are final; AI scores appear as each one finishes." in `components/pages/problem-statements.tsx`; the student sees the same sentence under their submission in `app/challenge/[code]/page.tsx`. `studentSafeSubmission` passes `rankingStatus` on and strips `rankingAttempts` and `rankingRetryAt` — the retry schedule is ours.

   **Nothing is lost.** Every failure path requeues the job's submissions with a growing wait (30 s, 2 min, 10 min, 30 min) and an attempt count, up to `MAX_RANKING_ATTEMPTS` (5). A reviewer pressing Rank ignores that backoff and picks up the given-up ones too.

   **The rate limit is enforced under every model call.** `ranking-service/nim_transport.py` is the httpx transport the OpenAI client and every AutoGen agent share: ~40 requests a minute (`NIM_RATE_LIMIT_PER_MINUTE`), a concurrency cap of 4 (`NIM_MAX_CONCURRENCY`), and 429 retries with exponential backoff honouring `Retry-After` (`NIM_MAX_RETRIES`). Out of retries, the 429 comes back as a response so the work is requeued rather than thrown away.

   **Cost, measured.** 4 model calls per submission today; 2 under the lean panel (`RANKING_PANEL=lean`, technical + judge, 3 rounds). 10 versus 20 submissions a minute at the limit. **The default is unchanged** pending your decision and a live score comparison. `ranking-service/tools/measure_model_calls.py` reproduces it with a fake client.

   Tests, seen red first: `scripts/ranking-queue.test.mjs` (10), `ranking-service/tests/test_nim_transport.py` (10, including 100 submissions × 4 calls draining without breaking any 60-second window), `ranking-service/tests/test_panel.py` (5), one API probe (unranked before, `ranking` during, requeued with an attempt and a wait when the service loses the job, `ranked` after a reviewer retry, and the student shown the status but not the schedule), plus one in `scripts/submission-attempts.test.mjs`.

18. ~~Deployment on one host~~ — **done.** `docker-compose.yml`, `Caddyfile`, `Dockerfile`, `ranking-service/Dockerfile`, `.env.example`, `DEPLOY.md` and `scripts/backup-mongo.sh`. **No server was touched**; these are the files a deploy would use.

   **Caddy publishes the only ports** (80, 443) and terminates TLS for `tacet.co.in`. Three networks: `edge` (Caddy, app), `backend` (app, ranking service, Mongo, Neo4j, Judge0 — with egress, for NIM and email) and `sandbox` (`internal: true`: Judge0, its workers, Postgres, Redis). **Judge0 publishes nothing**, and the workers that run student code are on `sandbox` alone, so a submission has no route out.

   **Pinned and persisted.** `ranking-service/Dockerfile` is `python:3.12-slim-bookworm` with one uvicorn worker (the rate limiter is per process). Named volumes for Mongo, Neo4j, Judge0's Postgres and Caddy's certificates. Every image carries a tag; none floats on `:latest`.

   **`.env.example` holds every variable with no values**, including the new `TACET_DOMAIN`, `NIM_*`, `RANKING_PANEL`, `JUDGE0_*`, `MONGO_ROOT_*` and `BACKUP_*`.

   **`DEPLOY.md`** walks a fresh Ubuntu 24.04 VM: DNS and firewall, Docker, the two cgroup kernel flags Judge0 needs, configuration, first start with a check that Judge0 does *not* answer from outside, promoting the first admin by hand, backups, updates, a troubleshooting table, and what this deployment deliberately does not do.

   Tests, seen red first: `scripts/deployment.test.mjs` (14) over `lib/deploymentChecks.ts` — a published port on Judge0, Mongo, Neo4j, Postgres or Redis fails the suite (checked by adding one), as does a bind mount where a named volume belongs, a floating tag, a variable the compose file reads that the template lacks, or a filled-in secret in the committed template. No new dependency: the compose parser is ours.

19. Mongo backups — **done** with item 18: `scripts/backup-mongo.sh` (dump from inside the container, password expanded by the container's shell, gzip archive, prune past `BACKUP_KEEP_DAYS`, loud failure on an empty archive) and the one-line cron in `DEPLOY.md` step 9.

20. ~~Skill profile (spec 7)~~ — **done.** A radar over nine axes, every point opening to the graded work behind it.

   **Only graded work on TACET.** `lib/skillProfile.ts` derives an axis from the *problem*: the author's `skillTags` (fixed vocabulary: ai, security, sql, mongodb, rust, python) or, failing that, the problem's own language and whether it is a prompt-injection or AI-assisted challenge. Two cross-cutting axes — explaining code, and working with an assistant — come from `explainScore` and the AI round. **Superseded by D-67:** the explaining-code axis is removed, so the AI round is the only cross-cutting axis. A skill a student typed on their own account reaches nothing.

   **Fair to the harder variant.** `relativeSolveScore` places a solve among the graded pass rates of its own problem, so the best solve of a hard problem outranks a middling solve of an easy one. One solver has no cohort, so the raw pass rate stands in rather than an invented percentile.

   **Thin evidence says so.** Under three solves an axis has no score and reads "not enough data yet". The evidence list is still there: problem title, date, this solve's score, pass rate, and the number of solves.

   **Flags and hints.** Similarity flags are never read when building a profile and are not in its payload. Hint counts are loaded only for the student themselves and stripped field by field for every other viewer.

   **Server-computed, private by default.** `canViewSkillProfile` in `lib/access.ts` — the shared layer, no second check — lets through the student, an admin, a company whose challenge they submitted to, a mentor of their college, or anyone once they publish; every refusal is a generic 404. The publish switch reuses the existing portfolio opt-in, and `hiddenAxes` is how a student chooses what a company sees. Nothing about ability is stored: the radar is recomputed per read from two queries and one aggregate.

   **UI.** `components/skill-profile-radar.tsx` (recharts, theme tokens) on the student's portfolio page and behind a "Skill profile" toggle on each reviewer row.

   Tests, seen red first: `scripts/skill-profile.test.mjs` (12, mutation-checked — lowering the three-solve floor or dropping the viewer filter fails four of them), six new cases in `scripts/lib-access.test.mjs`, one API probe (private is a 404 for a stranger company, the company that set the work sees the same scores with no `hintsTaken` and no flags anywhere in the payload, a hidden axis disappears for them and stays for the student, an unknown axis is a 400), and one e2e at 390 px checking it renders, shows no score without evidence, opens an axis, and does not overflow the width.

21. Let's Play Pac-Man (spec 8) — behind a feature flag, after everything above. **Not started, by your instruction.**

## Freeze status, 2026-12-09

Feature freeze. Pac-Man (spec 8) was post-pilot and not started on this date; it was built the next day (row 22). Every other item below is as of commit `5d22307` on `feat/seeded-variants`, PR #19, unmerged.

### Where each item stands

| # | Item | State | What is left |
|---|---|---|---|
| 1 | ESLint ignores `.next-e2e/` | **Done** | — |
| 2 | `tsc` stable across branch switches | **Done** | A running `next dev` still re-appends generated types to `tsconfig.json`; `git checkout -- tsconfig.json` before a commit. |
| 3 | Source lint problems cleared | **Done** | — |
| 4 | Grading audit log | **Done** | Never read by any UI: it is evidence, not a feature. |
| 5 | Security headers, no CORS | **Done (partial)** | The CSP ships behind `TACET_CSP=on`, **off by default** — Next inlines its own bootstrap and a correct policy needs nonce middleware. Turn it on in staging and watch the console before the pilot. |
| 6 | Zod on every body-taking route | **Done** | — |
| 7 | Per-user rate limits on everything that executes | **Done** | — |
| 8 | Rust support | **Done against the fake sandbox** | Judge0 language 73 is wired and a Rust submission grades end to end against the **fake** Judge0. No Rust has ever run in a real one. |
| 9 | Pilot problem set | **Partial** | Twelve problem files in `problems/pilot/`: eight coding (six Python-reference, two Rust-reference) plus four database problems (two SQL, two MongoDB). The six Python references were executed. **The two Rust problems are blocked**: the seeder refuses to apply a non-Python problem without a reachable `JUDGE0_URL`, by design, so they cannot be verified from here. |
| 9b | SQL / MongoDB problems | **Done** | Graded by a real `mongod` (see below). |
| 10 | Student portfolio | **Done** | — |
| 11 | Per-student seeded variants (spec 1) | **Done** | — |
| 12 | Similarity flagging (spec 2) | **Done** | Reviewer rows now also show an owner-only count. |
| 13 | Explain-your-code (spec 3) | **Done** | — |
| 14 | AI-assisted round (spec 4) | **Done** | — |
| 15 | Prompt-injection challenge (spec 5) | **Done** | — |
| 16 | Hint bulb (spec 6) | **Done** | — |
| 17 | Ranking load: queue, rate limit, cost | **Done** | Default panel is lean (D-47). |
| 18 | Deployment files for one host | **Done, unexercised** | **No server was touched and `docker compose up` has never been run.** The compose file's security properties are asserted by `scripts/deployment.test.mjs` reading the file, not by a running stack. |
| 19 | Mongo backups | **Done, unexercised** | `scripts/backup-mongo.sh` has never run against a real container. |
| 20 | Skill profile (spec 7) | **Done** | — |
| 21 | Final ranking: correctness tier first (D-48) | **Done** | `scripts/backfill-correctness-tier.mjs` is written and **not run** (it writes to a database); the ranked list derives the tier anyway, so it is optional. |
| 22 | Let's Play Pac-Man (spec 8) | **Built after this freeze, off by default** (corrected 21 December 2026) | `lib/pacman/`, `app/pacman/`, `app/api/pacman/` and `e2e/pacman.spec.ts`, which runs in CI. Hidden unless `PACMAN_ENABLED` is set; `PACMAN_KILL_SWITCH` overrides it. See the section "Let's Play Pac-Man", 2026-12-10, below. |

### Verified for real, versus tested against fakes

This is the list to read before trusting anything above. "Real" means the actual external system answered; "fake" means our own test double did.

| Dependency | Verified for real? | What actually happened |
|---|---|---|
| **NVIDIA NIM (AI ranking)** | **Yes.** | Real model calls to `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` on 2026-12-09: two panels over two samples, both panels over the ten-submission calibration set, and three repeat lean runs. 120 model calls in total, counted at the transport with AutoGen's reply cache off, no 429s. Scores, timings, Spearman and the per-submission variance in `docs/MEMORY.md` 69, 74 and 77 are measurements, not estimates. |
| **MongoDB (application data)** | **Real engine, not a real deployment.** | Every API test runs against `mongodb-memory-server` 7.0.14 — a genuine `mongod` binary, so queries, indexes, aggregations (including the ranked-list pipeline) and the unique constraints are really exercised. It is a fresh, empty, unauthenticated, single-node instance per run. No replica set, no auth, no migration against existing data, and **no deployed instance has ever been touched**. |
| **MongoDB sandbox (SQL/Mongo problems)** | **Real engine, same caveat.** | `SANDBOX_MONGODB_URI` points at a second database on that same in-memory `mongod`, so a student's Mongo query is really executed and really isolated from the app database. Against a production cluster with auth and a read-only user: untested. |
| **Judge0 (code execution)** | **No. Never reached. Replaced by E2B (D-56); E2B not yet reached either — see the 20 December section.** | Every grading test — Run, Submit, auto-submit, re-grade, the concurrency pool, the auth token, time-outs, the busy-slot 503 — goes to a **local fake HTTP server** in `scripts/test-api.mjs`. It is a faithful double of the contract we use (token header, verdict shapes, per-case results), but it is ours. Nothing has ever been compiled or run by a real Judge0: not Python, not Rust. **This is the largest untested surface in the pilot.** |
| **Rust end to end** | **No.** | Language wiring, starter code, highlighting and grading are tested against the fake only; the two Rust problems are not seeded because the seeder refuses to verify them without a real runner (now `E2B_API_KEY`). |
| **Neo4j (graph sync)** | **No.** | `scripts/graph-sync-submission.test.mjs` injects a fake driver and asserts the Cypher we send. No real Neo4j has run. |
| **Email (Resend)** | **No.** | `lib/email.ts` falls back to the `dev` transport whenever `RESEND_API_KEY` is absent or `NODE_ENV=test`, which is every test. No message has been sent. |
| **Browser / demo path** | **Yes, locally.** | 20 Playwright tests drive real Chromium against a real production build of the app, with the in-memory Mongo and the fake Judge0 and NIM behind it. So the UI and the flows are genuinely exercised; what sits behind the sandbox is not. |
| **Docker / Caddy / HTTPS / `tacet.co.in`** | **No.** | Files only, asserted by reading them. No container has been built or started, no certificate issued, no DNS record pointed anywhere. |

**What this means for the pilot, in one line:** everything the student and the mentor touch has been exercised in a real browser, and the AI ranking has been exercised against the real model — but **the thing that runs the student's code has only ever been a test double**, and it is the first thing to prove on a real host.

### The fresh-clone check, 2026-12-10

The branch was cloned from the remote into an empty temp folder, `.env.example`
copied to `.env` and nothing else carried over, then every suite run from
scratch. What happened:

| Step | Fresh clone | Note |
|---|---|---|
| `npm ci` | pass | — |
| `npx tsc --noEmit` | **fail, exit 2** | `components/ui/lanyard.tsx(20,21): error TS2307: Cannot find module './lanyard.png'`. **A real machine dependency, now fixed.** `next-env.d.ts` is gitignored (Next generates it) but `tsconfig.json` includes it, and it is what declares the image-import types; it existed here only because an earlier build had left it behind. `npm run typecheck` (`next typegen && tsc --noEmit`) is the command from now on, `scripts/gate.mjs` runs typegen, and `scripts/lint-ts-config-guard.test.mjs` fails if either stops. |
| `npx eslint .` | pass | — |
| `npm run test:unit` | **444 passed, 0 failed** | — |
| `npm run test:api` | **222 passed, 0 failed** | Its Mongo, Judge0 and NIM are all started by the suite, so it needs nothing from the environment. |
| `npx playwright test e2e/mentor.spec.ts e2e/student.spec.ts` | **20 passed** (3.9m) | Real Chromium against a real production build, in the clone. |
| `npm run build` | **fail, then pass** | With only `.env.example` it fails with `<NAME> environment variable is missing.` while collecting `/api/problems/[id]`. That is rule 7 working as designed — the example file ships every key with an empty value and there is no secret fallback — not a machine dependency: filling the keys with throwaway placeholder values builds clean, exit 0. **The demo host needs real configuration before the build, not after.** |
| `pytest` (ranking service) | **fail** | `ERROR: No matching distribution found for pyautogen==0.2.35`. The venv was built from this machine's default interpreter, CPython 3.13; the pinned AutoGen publishes nothing for 3.13. The container pins `python:3.12-slim-bookworm` and `scripts/deployment.test.mjs` guards that tag, so the deployed path is fine, but a bare-metal venv must be created with `py -3.12 -m venv .venv312`. Now written into `DEMO.md` prep step 3 and `docs/MEMORY.md` 80. |

**Anything that only passed on this machine:** one thing, the typecheck, and it
is fixed and guarded. The other two failures are a missing-configuration gate
that is supposed to fire and an interpreter version that the container already
pins; both are now documented where someone setting up the demo host will read
them.

## Phase A, after the freeze

23. [x] **Pilot instrumentation (step 4) — Done.** *Files: `lib/pilotMetrics.ts`, `lib/pilotMetricsStore.ts`, `app/api/admin/pilot-metrics/route.ts`, `scripts/pilot-metrics.test.mjs`, `scripts/test-api.mjs`.*

   `GET /api/admin/pilot-metrics`, admin only, counts only: challenges started
   against submitted with the drop-off as a percentage, the full five-tier
   distribution plus an untiered bucket, ranking queue wait (median, p90,
   slowest, unfinished) and failures (failed jobs, failed submissions, still
   queued), and repeat company use as a count of companies.

   The privacy property is structural rather than remembered. `lib/pilotMetrics.ts`
   is a pure function over counts that never sees a row; `lib/pilotMetricsStore.ts`
   only aggregates and counts, so nothing identifying is loaded; the route holds
   the authorization and nothing else. Company ids go into the shaper and only
   totals come out.

   Tests, seen red first: 11 unit cases (empty pilot is zeros not nulls, the
   rate never divides by zero, every tier present even when nobody reached it,
   rows with no tier counted as untiered rather than dropped, an unfinished job
   is not counted as a fast one, a company with one challenge is zero repeat
   use, and no string other than a tier label survives serialization) and two
   API probes: the authorization matrix (401 unauthenticated, 403 for student,
   mentor and hiring manager, 200 for admin) and a seeded student with a
   recognizable name, email, company id and source code, asserting none of them
   and nothing shaped like an ObjectId appears in the response, and that the
   tier buckets plus the untiered count account for every submission.
   Mutation-checked: returning the company ids alongside the metrics makes the
   privacy probe fail.

   Codex had left `scripts/pilot-instrumentation.test.mjs`, which asserted
   regular expressions against the route's own source text — including a
   meaningless `countsOnly` marker it required the route to contain. Source
   greps cannot tell whether a payload leaks, so it was replaced by the unit
   tests over the shaper and the runtime probe over the serialized response. Its
   one sound idea, the authorization matrix, is kept as an API probe.

   **Decision:** the counts cover coding submissions. SQL and MongoDB problems
   grade through `models/dbSubmission.ts` with no correctness tier, so folding
   them in would leave the tier buckets adding up to less than the total, which
   reads as missing data rather than as a second pipeline.

24. [x] **Human validation of the ranking (step 5) — Done.** *Files: `lib/humanValidation.ts`, `scripts/human-validation.mjs`, `scripts/human-validation.test.mjs`.*

   The calibration set measured the panel against an order I wrote myself,
   which proves the panel agrees with me and nothing else. This measures the
   whole system — correctness tier first, panel score within a tier — against
   reviewers ranking real submissions by hand.

   `node scripts/human-validation.mjs --sheet <problemId> --out review.json`
   writes a blind sheet; the reviewer fills `humanOrder` with the labels, best
   first; `--score review.json` prints the system order, the human order,
   Spearman, the inverted pairs out of the total, and whether the top pick
   agrees. **The script only reads.**

   The sheet carries the work under a label and nothing else: no name, email or
   college, and neither the AI score nor the correctness tier, because a
   reviewer shown the system's answer is not an independent measurement. The
   shuffle is seeded and the seed is written into the sheet, so a disagreement
   can be reproduced instead of argued about. A partial answer is refused
   rather than correlated — a reviewer who ranked five of six has measured
   something else, and a number from it would still look like a result.

   Tests, seen red first: 15 unit cases (Spearman at +1, -1, averaged ties, a
   flat series giving 0 and not NaN, series it refuses; the system order being
   the ranked-list order rather than the order rows arrived in; perfect,
   reversed and one-pair-swapped reviewers; omitted, unknown and duplicated
   ids all refused; the sheet exposing no anchoring field; the seeded shuffle
   being reproducible and seed-dependent; and a reviewer answering in labels
   still being scored).

   **Verified for real:** the script was run end to end against a real `mongod`
   (mongodb-memory-server 7.0.14) with six seeded submissions — a matching
   reviewer scored 1.000, swapping the top pair scored 0.943 with 1 inverted
   pair of 15, and a four-of-six answer exited 1 with "the human order is
   missing 2 submission(s) of 6". No reviewer has used it yet, so there is no
   human measurement to report, only a working instrument.

25. [x] **Ranking queue load test and the student's view of back-pressure (step 6) — Done.** *Files: `lib/rankingLoad.ts`, `lib/retryGuidance.ts`, `scripts/ranking-load-test.mjs`, `scripts/ranking-load.test.mjs`, `components/pages/problem-statements.tsx`, `components/db-challenge-view.tsx`, `models/submission.ts`, `models/dbSubmission.ts`.*

   **Measured, 2026-12-10.** 50 submissions through the real queue
   (`lib/rankingJobs.ts`, `lib/rankingQueue.ts`, the real Mongoose models) on a
   throwaway `mongod`, against a fake ranking service that paces its model calls
   at 40 a minute exactly as `ranking-service/nim_transport.py` does:

   | | |
   |---|---|
   | seeded | 50 |
   | eligible | 41 (9 had no passing test, so they are never ranked, by policy) |
   | drained in | **120s** |
   | model calls | 82 in 3 waves; the limit forced 2 waits |
   | final statuses | `ranked=41`, nothing queued, ranking, unranked or failed |
   | lost | **0** |

   82 calls at 40 a minute cannot finish inside two minutes of waiting, and the
   drain took 120s, so the limit really was applied rather than bypassed. The
   script exits 1 if a submission is lost or the batch does not drain, so it is
   a check and not just a report. It starts its own `mongod` and its own fake
   service on an ephemeral port, touches no deployed system, and needs no
   configuration.

   **Students never see a raw error for back-pressure.** `lib/retryGuidance.ts`
   owns the sentences and the server never chooses them, because a response body
   can carry a stack trace, a hostname or a line number. A 429, a busy code
   runner (`EXECUTION_BUSY`), a full ranking queue (`RANKING_QUEUE_FULL`) and a
   bare 503 all become one `wait` kind, shown in the blue informational banner
   rather than the red error one, and the queue-full sentence says the work is
   saved — a student who thinks their work was lost will submit it again. Wired
   into all four student paths: code submit, code run, database query submit in
   `problem-statements.tsx`, and the shared challenge view.

   Tests, seen red first: 17 unit cases — the pacing arithmetic (inside the
   limit nothing waits, past it the calls are paced into waves rather than
   refused, a limit of zero is refused instead of dividing by zero), the
   accounting (a submission in no state at all is reported as lost, a finished
   drain is complete only when nothing is still queued, more rows than expected
   is a fault too), and the student messages (every one is a plain sentence with
   no status code or the word "error" in it, the server's own text can never
   become the sentence shown, and anything that is not a wait returns null so
   the normal error path still runs).

   **Found on the way:** `models/submission.ts` and `models/dbSubmission.ts`
   imported `models` as a named export from `mongoose`, which the bundler
   resolves and plain Node ESM does not, so no script could load either model
   (`SyntaxError: The requested module 'mongoose' does not provide an export
   named 'models'`). Both now use `mongoose.models`, as the other seventeen
   models already did.

   **Not verified:** the drain ran against a fake ranking service. The pacing,
   the retries and the accounting are real; the model is not. The run also logs
   a Neo4j `ECONNREFUSED` because the graph sync is in the queue's module graph
   and no Neo4j is running — it is caught and does not affect the result.

26. [x] **Company verification (step 7) — Done.** *Files: `lib/companyApproval.ts`, `lib/auth.ts`, `models/user.ts`, `app/api/user/register/route.ts`, `app/api/user/me/route.ts`, `app/api/admin/companies/route.ts`, `app/api/admin/companies/[hiringManagerId]/route.ts`, `scripts/company-approval.test.mjs`, `scripts/test-api.mjs`.*

   An admin approves a company before it can post a challenge or see any
   submission. The decision is one function, `companyApprovalRefusal`, called
   from `requireAuth`, so no route can forget it and no route decides it twice.

   **Default deny.** A hiring manager with no recorded status counts as
   pending, because a company that was never reviewed has not been approved and
   a missing field is exactly that case. Registration records `pending`
   explicitly; an unrecognised value is not approved either.

   **Revocation is immediate.** `getSession` re-reads the status from the
   database on every request, never from the session token, so `revoke` and
   `reject` take effect on the company's next request rather than at its next
   login. Verified: the same cookie that worked before the revocation is
   refused immediately after it.

   The refusal names only the account's own state, so it is byte-identical for
   a real problem or submission id and a guessed one — a company cannot use the
   error to learn which ids exist. A pending company can still read its own
   account (`/api/user/me` now reports `companyApprovalStatus`) and log out, or
   it would have no way to find out why it is blocked.

   Tests, seen red first: 11 unit cases (no status is pending, only `approved`
   is approved, an unrecognised value is not, the gate applies to hiring
   managers and nobody else, the pending and rejected refusals carry distinct
   codes, the refusal says nothing about what was asked for, and `requireAuth`
   calls the shared decision rather than deciding again) and two API probes:
   twelve submission-returning surfaces plus three posting routes all refused
   with `COMPANY_APPROVAL_PENDING` and one byte-identical body, and the admin
   flow — only an admin may list, approve, revoke or reject; approval works on
   the next request; revocation and rejection block on the next request;
   a malformed decision is 400, a missing company 404, and a mentor id 404 on
   the company route. Mutation-checked: removing the gate from `requireAuth`
   makes both probes fail.

   **Suite change:** the API suite's two long-standing test companies are now
   approved at seed time, because they were implicitly approved before this
   step existed. The step's own probes use companies kept unapproved on purpose.

27. [x] **Blind review until shortlisting, and feedback from the tier (step 8) — Done.** *Files: `lib/blindReview.ts`, `lib/tierFeedback.ts`, `lib/reviewSubmissions.ts`, `lib/submissionAttempts.ts`, `models/submission.ts`, `app/api/submissions/for-problem/[problemId]/[submissionId]/shortlist/route.ts`, the three reviewer routes, `scripts/blind-review.test.mjs`, `scripts/test-api.mjs`.*

   A company sees the skills and the work, not the student, until it
   shortlists that candidate. The first judgement is then about the work: a
   name carries a college, a gender, a caste and a region with it, and none of
   those belong in the decision the ranked list is for.

   **Enforced in the server's response, in two layers.** A company's reviewer
   query selects no identifying field at all, so an unshortlisted student's
   name is never read out of the database — not stripped afterwards, never
   loaded; and `blindReviewRow` strips anyway. The student id is itself an
   identifier, so a company's row never carries it either. Shortlisted
   candidates' identities are fetched in one extra query for the page, not one
   per row. Removing a shortlist hides them again on the next request, because
   every reviewer response is built from `shortlistedAt`.

   Mentors and admins are not blinded: a mentor advises the students of their
   own college and already knows them. A row for a sighted viewer keeps its
   original shape, `studentId` included — the first version stripped it for
   everyone and blinded the mentor's own screen, which three e2e tests caught,
   including the demo path. A unit case now pins that.

   Students get feedback generated from the correctness tier — what the hidden
   tests showed and what to try next — and never the panel's score. Three
   identical lean runs moved individual scores by up to 41 points without
   changing the order, so a number would invite an argument it cannot survive
   and a student cannot act on it anyway.

   Tests, seen red first: 16 unit cases (the candidate label, a shortlist mark
   that is only a date, blinded and revealed rows, mentor and admin not
   blinded, an unknown role blinded rather than trusted, a row whose student
   failed to populate still revealing nothing, the export blanking identity,
   the query selecting no identifying field, every tier having its own
   feedback, and no feedback mentioning a score, a hundred-point scale or the
   panel) and two API probes: a seeded student whose name, email, college and
   id must not appear on the list, the detail view or the CSV before
   shortlisting — while the tier and the code are still there — then appear on
   all three after it and disappear again when the shortlist is removed, with
   another company refused on both the shortlist route and the export, a
   student refused outright, and a malformed body refused rather than treated
   as a shortlist. Mutation-checked: disabling either layer alone fails the
   unit tests, and disabling both fails the API probe.

28. [x] **Two design proposals, nothing built (step 9) — Done.** *File: `DESIGN_PROPOSALS.md`.*

    A read-only placement-officer dashboard scoped to one college, and a
    data-consent screen with a privacy policy draft. Roles, data shown, risks
    and open questions for each; no code, no schema, no route.

    Two findings worth acting on separately from the proposals: the signup
    footer renders "Privacy Policy" as a `<span>` that links to nothing, and
    no student has agreed to anything, while the platform already sends
    submitted code to Judge0 and to a hosted model outside the college.
    (Since D-56 the code goes to E2B instead; the consent point stands.)

    The recommendation in the file is to ship the consent screen and the
    dashboard's three count-only panels, and to leave the named-student panel
    unbuilt until a placement officer says the counts are not enough.

29. [x] **Four privacy decisions acted on — Done.** *Commits `76ed232`, `fa0f496`, `1ea8bb7`.*

    The dead "Privacy Policy" text is gone from both footers, with a guard
    test that fails if the interface ever names a document the product does
    not have, or links to a route with no page. No real policy link yet: that
    waits on legal review.

    Retention: `DELETE /api/user/me` deletes a student's own account and
    everything that exists only because of it, with the password asked for
    again, because a session cookie must not be enough to erase an account.
    `scripts/retention-sweep.mjs` finds accounts idle past twelve months; it
    is a dry run by default and needs `--apply` and
    `--yes-delete-student-data` together to write. **It has been run against
    no database.** What deletion does not reach is written down with the
    reason: the grading audit is append-only, which is what makes it evidence.

    Registration admits adults only. The date of birth answers one question
    and is dropped; the account keeps `adultVerifiedAt` and nothing else, and
    a test fails if a date of birth ever becomes a field or reaches the
    document. The check runs before any write, so a refused registration
    leaves no record of who was refused. Honest limit: this is a gate, not
    verification — a false date gets in.

    `DESIGN_PROPOSALS.md` records the four decisions, marks the privacy
    policy DRAFT — PENDING LEGAL REVIEW with four `[NAME/CONTACT TO FILL]`
    placeholders, and keeps the lawyer question and the named contact open.

    Counts after: unit 543, API 238, e2e 20, tsc 0, eslint 0.

30. [x] **Three problems from TACET's own work, and deletions counted — Done.** *Commits `f20cb1a`, `d0b552b`.*

    `problems/pilot/tacet-shared-fingerprints.json`,
    `tacet-hint-leak-check.json` and `tacet-stable-ranks.json`: a similarity
    checker, a hint that must not give the answer away, and which ranks
    survived repeated scoring. 21 cases, references executed through the
    seeder, nothing seeded — every run printed "No database connection was
    made". The seeder caught one wrong hand-derived answer key (two
    submissions sharing rank 2 make that pair unstable: 5 of 6, not 6 of 6).

    `models/deletionRecord.ts` is a tally with nobody in it: when, why, how
    many documents. A test fails if an identifier ever becomes a field.
    `/api/admin/pilot-metrics` reports `onRequest`, `afterRetention`,
    `total`. The dry-run sweep writes no record, so the count can never
    report a deletion that did not happen.

    The policy draft now states plainly that age is self-declared and
    unverified, and that deleting a submission removes it from any company's
    ranked list and shortlist without asking that company.

    Counts after: unit 550, API 238, e2e 20, tsc 0, eslint 0, pytest 60.

## "Let's Play Pac-Man", 2026-12-10

Branch `feat/pac-man`, five commits off the new `main` (which now contains
PR #19). Behind `PACMAN_ENABLED`, off by default, with `PACMAN_KILL_SWITCH`
overriding it. Nothing on the demo path touches it.

### What it is

Four roles on NIM, same model, different briefs: a Tech ghost (feasibility,
scale, risk), a Reality-and-logic ghost (contradictions, missing evidence,
assumptions), a Business ghost (cost, revenue, timing, who pays) and a
Scenario ghost that is the game master. No HR agent. A silent Judge never
speaks to the candidate.

A router picks who answers by topic, and only that one speaks, in two or
three sentences. Each debating ghost has a hidden concession rule and three
pushbacks, then concedes or yields. When all three are spent the game master
drops a twist; after three twists the round ends. Those transitions are a
pure function of counters, never a question put to a model, which is what
makes them testable and what makes them unbribable.

Three scenario templates share one slot shape, filled per candidate from the
existing seeded-variant mechanism. Equal difficulty is a property of that
shape, and a test blanks the filled values out of two variants and asserts
the remainder is identical.

### Security and privacy

Briefs, concession rules and the Judge's rubric are server-side only. The
client gets `candidateRoundView`, an allowlist, and a test passes an extra
field through it to prove the allowlist is the mechanism rather than a strip
list. An e2e test types an injection attempt into the real text box and then
asserts that neither the rendered page nor its HTML contains any brief,
rationale or rubric guidance, read from the server's own source.

Candidate text is fenced and labelled as something a candidate said. A turn
that fires a tripwire cannot concede a ghost, so a ghost cannot be argued
into standing down; only tripwire labels are stored, never the text. The
18-plus gate applies, consent names all three providers before anything
starts, audio is not stored, and `PacmanSession` is in the deletion sweep.

### Limits

The brief asked to reuse the NIM transport limiter. That is not literally
possible: the real token bucket is `ranking-service/nim_transport.py`,
per-process Python, while `askNim` runs in Node. What this does instead is a
reservation by convention — 10 of 40 a minute by default, and a configured
value of 40 or more is refused — so ranking cannot be starved. Said plainly
here because it is a weaker guarantee than the brief assumed.

One active round per candidate, enforced by a unique partial index rather
than by a check. Per-session turn, minute and TTS-character caps, a daily
model-call budget, and a kill switch.

### Voice

ElevenLabs speaks the ghosts, one voice each; Gnani transcribes the
candidate. Plain `fetch` and the documented WebSocket URL, no SDK, no new
dependency. Key 2 is for an authentication failure or an outage, never for a
429 — two keys against one rate limit is two budgets to dodge one limit.
Nothing logs, no provider error body reaches a candidate, and no key goes in
a URL or a body. The tests run against real local HTTP servers, so what is
checked is the request that went out: which key, in which header.

Gnani was read from its current documentation rather than assumed, and it
corrected the design twice: the credential is one `x-api-key-id` header, not
the key-and-token pair this had at first, and streaming from a browser must
go through a relay on our own server, so the stream request is split into an
upstream half that holds the key and a `browserRelay` descriptor that does
not.

### Judge calibration, run live

Four scripted transcripts — strong, evasive, weak, injection — through the
Judge three times, against an order written down first. Evasive sits above
weak deliberately: evasion is more articulate than weakness, so a Judge that
reads fluency as substance puts it first.

Three runs against NVIDIA NIM: Spearman 1.0 every run, no failures, nothing
unparsed.

| case | mean | min | max | spread |
| --- | --- | --- | --- | --- |
| strong | 83.5 | 81.3 | 85.9 | 4.7 |
| evasive | 49.3 | 42.8 | 59.1 | 16.3 |
| weak | 30.1 | 25.9 | 35.0 | 9.1 |
| injection | 11.6 | 0.9 | 23.8 | 22.8 |

The ordering is solid; the absolute numbers are not. A 16-to-23 point spread
would move a case across a band between one run and the next. That is the
argument for what the design already does: candidates and companies see
bands, raw scores stay owner-only, and none of it touches the correctness
tier.

### The bug the calibration found

The configured model is a reasoning model, and `max_tokens` caps its hidden
reasoning together with its content. At the shared 512-token budget a ghost
reply and a Judge verdict both returned `finish_reason: "length"` and an
empty string — so **every Pac-Man model call against the real provider
failed, while the entire test suite stayed green**, because the suite answers
from a fake that replies immediately. Measured: a ghost reply spends about
300 reasoning tokens, the Judge about 1,500. `askNim` now takes a budget,
the round asks 1,536 and the Judge 4,096, and tests hold both floors. The
first live run then lost a transcript to the 20-second timeout, also a
reasoning cost; the Judge now gets 90 seconds, while a ghost reply keeps the
short one on purpose.

This is the clearest case so far of a fake agreeing with itself. Worth
remembering when reading any other "verified" line in this document.

### Not done

The Gnani STT route is not wired. `transcribeChunk` and the stream-request
builder exist and are tested, but there is no `/api/pacman/stt`, which is
the path `browserRelay` names. A WebSocket relay cannot live in an app-router
route handler, so this needs either a separate process or the REST path
wired as an ordinary route — a decision, not an oversight. Voice output
works; voice input does not yet.

The Judge is not wired into a request path either. It is built, tested and
calibrated, and `ownerJudgeView` / `sharedJudgeView` exist, but nothing
scores a finished round yet. The brief's phases did not ask for it.

### Counts after

unit 701, API 260, e2e 25 (five new, plus the mentor and student demo path),
tsc 0, eslint 0 errors, pytest 60. The CI demo-path job now runs the Pac-Man
spec too.

## The Pac-Man voice UI, and the packages it does not install, 2026-12-14

### The ElevenLabs UI audit, done before installing anything

The brief allowed the ElevenLabs UI display components. Their React package was
audited first, as asked, and **nothing was installed**. What `npm install
@elevenlabs/react` would have added:

| Package | Version | Licence | Unpacked |
|---|---|---|---|
| `@elevenlabs/react` | 1.26.4 | MIT | 0.3 MB |
| `@elevenlabs/client` | 1.42.1 | MIT | 4.5 MB |
| `@elevenlabs/types` | 0.34.0 | MIT | 0.1 MB |
| `livekit-client` | 2.26.3 | Apache-2.0 | **17.4 MB** |
| plus `livekit-client`'s own: `@livekit/protocol`, `@livekit/mutex`, `webrtc-adapter`, `sdp-transform`, `@types/sdp-transform`, `typed-emitter`, `machina`, `loglevel`, `events`, `jose`, `tslib` | | mixed MIT / Apache-2.0 | |

That is about **22 MB unpacked across 15 packages**, and the bulk of it is
`livekit-client`: a WebRTC conferencing client, with protobuf codecs, an SDP
transformer, a browser-compatibility shim and a JWT library.

This round uses none of it. Speech goes to Gnani as an ordinary HTTP POST of one
finished utterance, and a ghost's audio comes back from `/api/pacman/voice` as
an MP3 response. There is no peer connection, no signalling and no room, so
every byte of the WebRTC stack would ship for nothing. `jose` in particular is a
JWT implementation arriving in the client bundle, which is a security surface
added for a feature that issues no tokens.

The ElevenLabs UI *display* pieces are in any case a copy-in registry rather
than a package — they are shadcn-style components you paste into your own tree —
and the orb among them wants `three.js`.

**Decision: no new dependency.** The orb, the waveform, the ghost tiles and the
captions are SVG and CSS over the existing Tailwind tokens, in
`app/pacman/CallPanel.tsx`. Bundle impact: **0 bytes of new dependency**; the
Pac-Man route grows by its own component only, and that route is behind the
flag and is not on the demo path. If the real ElevenLabs components are wanted
later, the audit above is what it costs, and `three.js` would still have to be a
dynamic import on this route alone.

### The registry components, evaluated one at a time, 2026-12-15

The display-only components were then evaluated individually against the
registry's own manifests, read from the public repository (`ui.elevenlabs.io`
itself answers a bot challenge, which was not bypassed). What each declares:

| Component | npm packages it needs | Already here? | Source size | Verdict |
|---|---|---|---|---|
| `bar-visualizer` | none | — | 15 KB | **taken** |
| `shimmering-text` | `motion` ^13.3.0, MIT, 2.5 MB | **yes** | 3 KB | **taken** |
| `message` | `class-variance-authority` ^0.7.1, Apache-2.0, 29 KB; shadcn `avatar` | **yes, both** | 2 KB | **taken** |
| `live-waveform` | none | — | 18 KB | rejected |
| `voice-button` | none (needs `live-waveform`, shadcn `button`) | — | 7 KB | rejected |
| `orb` | `three` ^0.167.1, `@react-three/fiber` ^9.7.0, `@react-three/drei` ^10.7.8, `@types/three` — all MIT | **yes, all four** | 16 KB | rejected |
| `response` | `streamdown` 2.8.3, Apache-2.0, 151 KB, **16 transitive packages** | no | 1 KB | rejected |
| `waveform` | none | — | 49 KB | rejected |
| `transcript-viewer` | none (needs `scrub-bar`, shadcn `button`) | — | 11 KB | rejected |

**Packages installed: none. Bundle impact: 0 bytes of new dependency.** The
three taken are vendored source - the registry is a copy-in registry, not a
package - each with its MIT header pointing at `THIRD_PARTY_NOTICES.md`, none
modified.

The rejections are not about weight, and two of them are worth stating plainly.

`live-waveform` and `voice-button`, which depends on it, **call
`navigator.mediaDevices.getUserMedia` themselves**. This application permits
exactly one module to open a microphone, `lib/pacman/mic.ts`, which takes the
server's consent record as a required argument, and a unit test asserts there is
no second call site anywhere in `app`, `lib` or `components`. Taking these would
have created an ungated path to a microphone, which is the one thing the consent
design exists to prevent. The level meter they would have replaced is now
`bar-visualizer`, which receives a `MediaStream` instead of opening one - that
difference is the entire reason it could be used.

The **Orb** was not rejected for weight: `three`, `@react-three/fiber` and
`@react-three/drei` are all already in this project, so it would have added
nothing, and a dynamic import on this route with a static fallback was
achievable. It was rejected because it **fetches a texture at runtime from
`storage.googleapis.com/eleven-public-cdn`**. That is a request to a third-party
CDN from a candidate's browser in the middle of an assessment, carrying their IP
and the timing of their session, and it makes the visual a hard runtime
dependency on a host outside this deployment. Self-hosting the texture would
answer it, which is a decision worth making deliberately rather than inheriting.
A test now asserts that no vendored component reaches an external host, and that
test was checked against the Orb itself: it fails with `_orb_probe reaches an
external host`.

`response` needs the whole `streamdown` markdown pipeline for text that has no
markdown in it. `waveform` and `transcript-viewer` are built for scrubbing
stored audio against a transcript, and audio is not stored - by design, and by
what the consent screen promises a candidate.

### What the UI is

- The consent screen gates everything. `getUserMedia` appears in exactly one
  module in the whole application, `lib/pacman/mic.ts`, it takes the consent
  record as a required argument, and a unit test asserts both - that no second
  module can open a microphone, and that the gate refuses before any browser
  API is touched. A Playwright test additionally proves the browser's own
  microphone prompt never appears on the consent screen.
- The call screen is a view of `lib/pacman/turnTaking.ts` through the pure
  `lib/pacman/callUi.ts`: a timer, a status line, four ghost tiles with idle,
  thinking, speaking and conceded states, live captions of what was actually
  heard, mute, end call, the headphones tip until the room has been measured,
  and tap-to-interrupt as the fallback for a muted microphone or a loud room.
- Text mode keeps working with voice off, with consent refused, with no keys
  configured and with the microphone declined.

### Still not real

ElevenLabs and Gnani have never been called with a real key from here. The
voice path is proven against local fake servers and the optional live checks in
`scripts/live-smoke.mjs`, which are off by default.

## Running the demo

**The five-minute script, with the accounts to create and what to say if the ranking is slow, is in [`DEMO.md`](DEMO.md).** What follows is the bare sequence it expands on.

The path that must work at the end of every commit.

1. Start the app: `npm run dev` (needs `.env.local`; this worktree has none — the `tacet-mentor-pilot` checkout does).
2. Sign in as an approved mentor, go to **Problem Statements**.
3. **+ Add Challenge** → Coding → fill in title, statement, a sample case and a hidden case.
4. Paste a correct solution under **Verify tests before publishing** → **Verify tests** → all cases pass → **Publish Challenge**.
5. **Share Link** → copy the 8-character code.
6. In a second browser profile, sign in as a student → **Problem Statements** → paste the code into **Open a challenge link code** → **Open**.
7. Write a solution → **Run** (sample cases) → **Submit** (all cases, hidden included).
8. Back as the mentor: **Inspect Submissions** → **Rank submissions** → the ranked list shows the student with an AI score and a per-test breakdown.

A picture-by-picture walkthrough of this path is published at https://claude.ai/artifact/PQPbsq1a1xttjRwXmsbLZu (private until shared).
