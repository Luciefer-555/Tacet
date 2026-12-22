# MEMORY — TACET

- Staged problems: definitions and detailed progress are private Mongo fields. `lib/problemStages.ts` supplies legacy one-stage fallback; `lib/access.ts` owns stage gating. See D-49. Browser portfolio code imports limits from `portfolioLimits.ts`, never the server ZIP builder. E2E uses webpack and offline font responses so linked worktree dependencies work without Google Fonts.

**Purpose:** Dense, day-one facts for any new agent or session.
**Last updated:** 2026-12-08
**Read this when:** at the start of every session.

> **Agents: append here whenever you learn something durable** (a gotcha, a working command, a decision that matters). Keep this file under 150 lines. Never write secrets here.

---

## What this is
TACET (formerly SyncIn → SEBBY → Rhiley/TACET) is a Next.js + MongoDB + Neo4j platform. Companies and mentors post problems; students submit; AI (Seashell) ranks; hiring teams see the top. The college pays. Repo folder on the founder's machine: `Sync-in`. Founder: Sharu (solo, student, Bengaluru). Pilot path: HOD → IBM. Focus: tech jobs only.

## Current state (2026-12-01)

- API CI runs `TEST_API_MODE=prod` against a webpack production build with temporary HTTPS doubles. Local `npm run test:api` defaults to dev. Use `TEST_API_PORT` if the default port is occupied.
- Rebrand to TACET **done and verified**. Fonts migrated, **browser verification still open** (T-03).
- Working: 3 roles (student, hiring_manager, mentor), 5 problem types (open-ended, coding stdin/stdout, coding function-signature [Java], SQL, Mongo), share-code challenges, timed tests, stats, logout. Notes and Classes are shelved from the mentor pilot branch.
- Missing: HOD dashboard, shortlist flow, student proof pages, demo seed data, real email, more languages. See TASKS.md.
- Agent tooling: Antigravity and Cursor free tiers both hit usage limits. Keep prompts self-contained.

## Intentional legacy (do NOT "fix")
| Leftover | Why |
|---|---|
| Mongo DB name `seeby` | Renaming risks orphaning data |
| `syncin.vercel.app` in metadata | Real deployment URL until a domain exists |
| `syncin@` profile ID prefix | Old accounts must keep working; parse both prefixes |
| `syncin@TEST...` fixtures, `admin@syncin.edu` in `scripts/` | Test/seed data |
| `Sync-in` folder name | Local path, scripts reference it |
| "syncing" in `lib/graphSync.ts` | English verb, not the brand |
| Agent names Seashell / Shellfish / Sand Flea | Deliberate codenames |

## Gotchas already hit
1. **Tailwind v4 ignores `tailwind.config.js`** unless linked with `@config`. Define tokens in `@theme` in `globals.css`. Verify with `getComputedStyle`, not the build.
2. **Fonts are never committed.** All four load through `next/font/google`, so there is no local file and no build fallback. Legacy: the display font used to be Melodrame (`melodrame.ttf`, personal-use licence, gitignored). It was replaced by Bricolage Grotesque (SIL OFL 1.1) in D-50. `public/fonts/` stays gitignored in case an old local copy lingers.
3. **Instrument Serif has no bold.** Never `font-bold` on it.
4. **Canvas text needs fonts loaded first.** Await `document.fonts.load(...)` before drawing lanyard card and Wrapped export.
5. **PowerShell mangles inline `node -e`** with quotes. Write a script file instead.
6. **Code runs in E2B, not Judge0** (D-56). E2B's free plan allows about 1 sandbox creation a second and 10-20 at once; `lib/runner` paces and queues to stay inside that.
7. **Sandboxes have no network** (`allowInternetAccess: false`). Grading harnesses must be dependency-free (Java's is a hand-rolled JSON parser).
8. **Java submissions must use `public class Main`.** Flagged in the UI.
9. **Answer keys are `select:false`.** Re-select only in the grading path. An earlier leak of `expectedResult`/`referenceQuery` to any authenticated user was a P0 that has been fixed. Don't regress it.
10. **Duplicate submissions race** unless the unique index exists. `Submission` and `DbSubmission` both have `{problemId, studentId}`.
11. **`collegeId` for users is a string** (e.g. `CAMPUS_DEFAULT`), not an ObjectId. `DbProblem.collegeId` was wrongly ObjectId and caused a 500; now String.
12. **Logout is global.** `loggedOutAt` revokes every session for the account.
13. **Old `sebby_session` cookies are ignored.** Everyone was logged out once at the rename.
14. **A passing build proves little.** Always verify in a browser or with real API calls.
15. **An agent once dumped `.env.local` into its output.** Tell agents never to print env files.
16. **The old `_status-reset-passwords.ts` was removed without being run** (T-05). It would have changed five users' password hashes and marked their emails verified. Login remains unconfirmed because the Mongo SRV lookup times out in Codex.
17. **The reported +1.37M-line diff was caused by untracked local runtime files:** `ranking-service/venv/` and a Tesseract installer. The tracked diff was 6,523 additions / 7,212 deletions. `ranking-service/venv/` must stay gitignored.
18. **Mongo query grading runs on the production Atlas cluster** in ephemeral `tmp_eval_*` collections. Confirm none are left behind.
19. **Auto-promotion of dropped-connection drafts is opportunistic,** not a background job. Runs on the next relevant API call after deadline + 5 min.
20. **Failed Shellfish variants** (`generationFailed: true`) must never be assigned to students.
21. **Codex's sandbox has no outbound DNS for the Mongo SRV lookup.** It cannot verify MongoDB connectivity from this environment.
22. **The old `uploads/` ignore pattern hid `app/uploads/` from search and commits.** The repository now uses `/uploads/` for the runtime upload root, while `app/uploads/[...path]/route.ts` remains tracked and must stay included.
23. **Every test case is limited inside the sandbox**: `timeout -s KILL 5s`, `ulimit -f` (output cap) and `ulimit -u 256`, written to `case.sh` by `lib/runner/e2b.ts`; the sandbox lifetime is the backstop. Exit 137 at or past the limit is a time-out, 153 (SIGXFSZ) an output flood. Prove network isolation with `scripts/e2b-smoke.mjs`'s `network-blocked` check, not from the option alone.
24. **The e2e suite enforces the challenge rate limiter on purpose** (`CHALLENGE_RATE_LIMIT_USER_MAX=5`, 15-minute window, set in `e2e/global-setup.ts`), and every student test signs in as the same seeded student. `e2e/student.spec.ts` opens ten share codes, so the budget ran out part-way through the file and whichever test came next got the 429 page. That was the "flaky e2e test". `resetChallengeLookupLimits` in `e2e/support/seed.ts` clears only the `challenge:` keys in a `beforeEach`; `screenshots.spec.ts` still has to exhaust the limit itself to assert the 429 page.
25. **Next appends its generated type paths to whichever tsconfig it is given,** and `exclude` does not stop it. The e2e build (`NEXT_DIST_DIR=.next-e2e`) therefore wrote `.next-e2e/types/**` into the shared `tsconfig.json`, and a stale e2e build then broke `tsc --noEmit` for the whole repo with `TS2307` on deleted routes. `next.config.js` now points the e2e build at `tsconfig.e2e.json`. A running `next dev` still appends `.next/dev/dev/types/**` to `tsconfig.json`; that one is harmless churn, not a gate failure.
26. **ESLint was reporting 19,745 problems because `.next-e2e/**` was not ignored**; only 459 were real. `npm run lint` is now a usable gate: 0 errors. `no-explicit-any` is a warning (270 left) held down by `scripts/ratchet-guard-any.test.mjs`, which fails if the count grows.
27. **`VariantGeneratorForm` in `components/pages/problem-statements.tsx` is complete but not mounted,** and `app/api/problems/create-with-variants/route.ts` already serves it. It is the UI half of the AI variant generator — groundwork for per-student seeded variants. Do not delete it as dead code.
28. **`scripts/` holds one-off debug scratch** (`test-webgl.js`, `test-gltf.js`, `parse-mp4.js`, `find-imgs.js`, `inspect-dom.js`, `test-chrome.js`, `debug-context.js`, `run-tests.mjs` — which documents that it cannot do its job). They lint clean now but are deletion candidates; ask before removing.

## Commands that work
```
npm run build && npm run start            # production check
git status --short ; git diff --stat      # before every commit
```
- Verification scripts live in `scripts/`; class-specific verification scripts were removed with the shelved Classes feature.
- Playwright is installed and used for browser passes (script files, not inline).
- Neo4j Desktop must be running at `bolt://127.0.0.1:7687`.
- ranking-service start command: `UNVERIFIED`. Add it here.

- `npm run test:api` runs a local fake code runner and fake ranking service (`TACET_TEST_RUNNER_URL`, `RANKING_SERVICE_URL`); it never calls E2B. Fixture code containing `PASS_ALL` passes every case, `PASS_VISIBLE` only the sample case; `VERDICT_TLE`/`VERDICT_COMPILE`/`VERDICT_CRASH`/`VERDICT_FLOOD` force a verdict and `RUNNER_DOWN` an outage.
- `scripts/e2b-smoke.mjs --allow` runs REAL E2B checks (billed, opt-in, never in CI); `scripts/e2b-template/build.mjs --allow` builds the `tacet-runner` template. Both need `E2B_API_KEY` in the environment (`node --env-file=.env.local ...`).
- `next dev` (used by `test:api`) appends `.next/dev/dev/types/**/*.ts` to `tsconfig.json`; revert it before committing. After deleting a route, clear `.next/types`, `.next/dev/types` and `.next-e2e/types` or `tsc` fails on stale validators.
- Ranking-service tests need a venv; this worktree has none, so run pytest with the main checkout's `ranking-service/venv` interpreter and the env vars from `scripts/test-ranking.mjs`.

## Key identifiers
- Cookie: `tacet_session`. localStorage: `tacet_user`. Both from `lib/constants/auth.ts`.
- Runner languages and their compile/run commands: `LANGUAGE_COMMANDS` in `lib/runner/policy.ts` (python, java, c, cpp, rust, sql) and its Python twin in `ranking-service/sandbox.py`; the toolchains are in `scripts/e2b-template/template.mjs`. Change all three together.
- Models: `SANDBOX_MONGODB_URI` is the optional isolated grading DB.
- Fonts: `font-display` Bricolage Grotesque (wordmark + hero only), `font-serif` Instrument Serif, `font-sans` Geist, `font-mono` Geist Mono.
- Brand casing: `TACET` in wordmarks, `Tacet` in prose.
- SQL DbProblem Run is browser-local sql.js/WASM using the exact stored `schemaDefinition`; Mongo Run remains `mongo-preview` server-side. The SQL seed route must never select answer-key fields.
- SQL DbProblem creation also uses in-process sql.js for reference-query verification; the old ranking-service `/execute-sql` fetch caused saves to fail when that service was unavailable.
- `MONGODB_URI` is the only supported Mongo connection variable. Use `npm run seed:dev -- --allow` only against a database ending `_dev` or `_test`; generated passwords are intentionally not logged. For a chosen local-only password, pass `TACET_DEV_SEED_PASSWORD` in the shell and add `--set-password`. Test harnesses use `NODE_ENV=test` and local/in-memory Mongo, never Atlas. `TACET_TEST_HARNESS=1` is rejected at production startup.
- Design: cream `#FAF7F2`, text `#1A1A1A`, accent `#3F3FF3`. Landing is dark on purpose.

## Known bugs / risks
- Submissions: one document per student per problem; `attempts[]` holds every try and top-level fields mirror the best attempt (unique `{problemId, studentId}` index kept). Legacy documents without `attempts` count as attempt 1.
- Ranking runs as a background job (`RankJob`, ranking-service `/rank-jobs`); jobs live in the Python process's memory, so a restart marks them failed and the reviewer re-ranks.
- Student access for share link, Run, Submit, timed start and draft is one rule: `lib/access.ts` `canSubmitToProblem` (unrevoked unlock from the current code for restricted mentor challenges). `studentCanAccessProblem` wraps it with DB lookups. Denials are a generic 404 (decision 2026-11-28: keep 404, never 403, so ids and codes cannot be probed). Open-problem verified-email visibility and company college targeting are unchanged.
- Reviewer ownership is `lib/scope.ts` `ownedProblemFilter` (for-problem, rank).
- `lib/email.ts` sends nothing (stub).
- Community POST route may still trust a body `authorProfileId` (T-21).
- Hiring managers' company name once lived in `collegeName`; partial cleanup only (T-22).
- Tesseract is weak on low-res handwriting; Shellfish openers are repetitive.
- Login response is `{ username, role }`; sidebar/nav may lack college info until reload.

## Where things are documented
PRD.md (what/why) · ARCHITECTURE.md (how) · RULES.md (do/don't) · DESIGN.md (UI) · TASKS.md (work) · DECISIONS.md (why we chose) · FLOW.md (flows + workflow).

## Open questions
- Pricing unit for colleges? What does the HOD need to see on day one?
- Custom domain choice?

## SVCE pilot handoff (updated 2026-11-28, branch `feat/challenge-workspace`, pushed)
Goal: pilot with one SVCE department by 2027-01-01. Mentor creates a restricted challenge, shares a link/code, sees a ranked list. Keep it simple: no Notes tab, no new AI agents. One gap per commit, push after every commit, typecheck + unit + API + relevant e2e, prove each fix with a test that fails without it.

**All planned gaps are done (oldest first):** 63f3ab4 lockfile · be27c22 G1 submit any enabled language · 5903ebb G2 mobile picker · 6e1a3e3 G3 timed tests from link · 16fa0ec probe fix · eb6794d G6 resubmits + best-attempt ranking · fec931f G5 per-test breakdown · ab8f7a5 G7a bounded concurrent grading · 01c610d G7b background ranking · 0ffb009 G10 leaderboard deleted · 8b3fbfd card submission count · f78c17d G11 one access rule · cb6d61b G12 Run limit + shared Judge0 slots · e00c1ba G13 Judge0 auth token + production checklists · 1cb1413 G14 paginated reviewer list + detail route · 8ad5621 G15 e2e pilot flow (@smoke) · df5bf8a G4 verdicts, s/KB units, denied-access copy · 513d96c G8 sample-case panel + C/C++ highlighting · 4659f66 G9 PILOT_MODE.

**Decisions:** `maxAttempts` per coding challenge (default 3, 1-10); timed and non-coding = 1 attempt. One submission doc per student with `attempts[]`; best = highest pass rate, tie earliest; unique {problemId, studentId} kept. Rank: pass % then AI score then earliest; 0% visible, unranked; flags saved; better attempt after ranking sets `rankStale`. Hiring managers do not see mentor challenges. Students never see classmates. Restricted mentor challenges require a valid share-code unlock; class membership alone grants no access. Open-problem verified-email checks are unchanged. Denied = generic 404 in the API; the UI says "This code is invalid, expired, or not available to you. Ask your mentor for a new link." A case passes only when Judge0 accepts it and the output matches (TLE never passes). Run and Submit have separate limits; at most `JUDGE0_MAX_ACTIVE_REQUESTS` (default 8) Run/Submit requests use Judge0 at once, else 503 EXECUTION_BUSY. Production refuses to execute without `JUDGE0_AUTH_TOKEN`. `PILOT_MODE` is runtime (via /api/user/profile) and only hides UI.

**Before the pilot (operations, not code):** build the E2B template and pass `scripts/e2b-smoke.mjs` (DEPLOY.md step 3), work through the ranking-service checklist in `docs/deployment-secrets.md`; set `PILOT_MODE=true`; confirm the Vercel function timeout covers Submit for your largest test set; record the ranking-service start command and Python version here (still UNVERIFIED).

**Pre-merge review (2026-11-28, fresh reviewer, whole branch vs main):** fixed H1+L4 a8233ae (timed session closes only after a graded submission; auto-submit claims the session and grades through a Judge0 slot), H2 6d1cc17 (regenerate keeps students who open the new link), H3 8ba69bf (login counts only failures per account+IP, LOGIN_IP_MAX 500; challenge lookups 30/user, 600/IP), M1 a44b5de (DB problems: college targeting, no share code; fixed the 6 Mongo sandbox probes), M2 ad354d8 (timed challenge locked until the clock starts; Run needs an active session), M4 f25b468 (access before status for every format), M5 3a21f7f (no AI rationale for students), M6 95da754 (64 KB code cap app+service, 10-minute job deadline, prompt fences), M7 c1387da (≤50 test cases, 32 KB each), L1 0a24df3 (Zod on timed-test routes, generic 500s), L8 c9a3a24 (no harnessSource), plus follow-redirects 4706dc1 and axios removed 41b0aa5. Probes: 3458702. L3 (student without a college → 500) did not reproduce: the probe returns 200 and stays as a regression check.

**Deferred, with reasons:**
- **M3** hidden test cases are not `select: false` (AGENTS rule 4). Every student route filters them today (checked in review), but one missed filter would leak them. Fix needs a data-shape change and migration: do it **after the pilot and before any company problems go live**.
- **M6 (rest)** ranking batches are not chunked; one job sends every eligible submission and the service scores them sequentially (O(n²) prompt size with siblings). Fine for one department; chunk before larger cohorts.
- **L2** legacy students with `emailVerified` unset can open open problems but not Run/Submit; the email-gate message mentions "account recovery". Open problems are not part of the pilot.
- **L5** `problems/open` and `db-submissions/for-problem` are not paginated. In PILOT_MODE mentors cannot create DB problems.
- **L6 (fixed Dec 2026)** `problems/create` validates `timeLimit` as a whole number of minutes from 1 to 1440; a bad value is a 400 naming the field instead of a failed write. It still has no single schema for the whole body — the scalars are checked field by field — but every field that reaches the document is now checked.
- **29** Zod coverage is easy to misread. 23 of the 46 `app/api` routes read a body; several validate with a schema kept in `lib/` (`verifyTestsSchema`, `functionTestCasesSchema`, `referenceFieldsSchema`, `scheduleFieldsSchema`), so grepping for a zod import undercounts badly. `scripts/zod-body-validation.test.mjs` looks for a `safeParse` call instead, and is the ratchet that keeps new body-taking routes honest.
- **30** `validateProblemCreateInput` must see the raw payload, not a parsed one: its job is to reject fields a client must not send (`visibility: 'open'`, `sourceUrl`, `hintsEnabled`), and a Zod object strips unknown keys before it could notice them. Both create routes call it first, then parse.
- **31** The runner slot pool and the SQL/Mongo sandbox bound concurrency, not frequency. Every executing route therefore also needs a per-user limiter; `scripts/execution-rate-limit-guard.test.mjs` enforces it. There are three budgets: `run` (Run and Mongo preview), `submission` (Submit and database submit) and `authoring` (a mentor verifying their own reference solution or query, 40 per 5 min). Limiters are off under test unless the harness allowlists them, so a missing call is invisible in a green suite — that is what the guard is for.
- **32** `lib/challengeLanguages.ts` is the only declaration of the supported challenge languages; `scripts/challenge-languages.test.mjs` fails if a second copy appears. Adding one means: `CHALLENGE_LANGUAGES`, its compile and run commands in `LANGUAGE_COMMANDS` (`lib/runner/policy.ts`, mirrored in `ranking-service/sandbox.py`) plus its toolchain in `scripts/e2b-template/template.mjs` (D-56), a label, a starter template in `app/challenge/[code]/page.tsx`, and optionally a CodeMirror mode. Function-signature grading is Java-only (`buildJavaHarness`).
- **33** Submission pass rates live in two places: `attempts[].passRate` per try, and top-level `correctnessScore` mirroring the best one. There is no top-level `passRate`; asserting on it reads undefined and the test fails for the wrong reason.
- **34** `node --test` output piped into `head` deadlocks on Windows: the closed pipe stalls the runner and the suite looks hung for ever. Redirect to a file and grep the file. `npm run test:unit` is about 5 seconds, so anything past a minute is a pipe, not a slow test.
- **35** The seeder executes a reference solution before it writes (`scripts/seed-open-problems/verifyReference.mjs`). Python runs locally through `python -I` (stdlib only, the pure-Python rule); every other language runs in one E2B sandbox and needs `E2B_API_KEY`, and without it `--apply` refuses the problem. Windows prints CRLF and the sandbox prints LF, so the local runner normalises CRLF before comparing.
- **L7** (closed) There is no code-execution fallback in any environment: without `E2B_API_KEY` the app refuses to start (production and development) and the runner throws `misconfigured`; nothing is sent. A language with no `LANGUAGE_COMMANDS` entry is refused before a sandbox exists, never run as Python. Judge0 is gone (D-56).
- **npm audit** 7 moderate, all one dev-only ReDoS in minimatch via typescript-eslint; needs a lint-toolchain upgrade.

**Open items:** (1) Ranking jobs live in ranking-service memory: it must not sleep, scale to zero, or run more than one process. (2) Option B (move the grandfathered routes onto lib/access + lib/scope) is after the pilot. (3) PILOT_MODE limits what a mentor can create on the server too (403 `PILOT_MODE`, `pilotCreationRefusal` in `lib/pilotMode.ts`, coding only); everything else about it is UI only. A new problem-creation route must call it, and the API suite runs with the flag on, so its database problems are published by a company. (4) e2e challenge lookups are limited to 5 per student per 15 min: spread new challenge tests across seeded students. (5) `npm run build` needs MONGODB_URI etc.; the e2e suite builds with its own test env. (6) Python tests importing ranking-service/agents.py create an AutoGen `.cache/` in the repo root; delete it, never commit it.

36. **`correctnessScore` is a fraction, not a percentage.** It is stored 0–1 (`passedCases / totalCases` in `lib/submissionGrading.ts`); `lib/reviewSubmissions.ts` and `lib/portfolio.ts` multiply by 100 for display. `attempts[].passRate` uses the same scale. A `Math.round(score)` with no `* 100` renders a perfect score as "1%".
37. **Left-shifting into bit 31 overflows in JavaScript.** `0o100644 << 16` is negative, so `Buffer.writeUInt32LE` throws `ERR_OUT_OF_RANGE`. Multiply by `0x10000` and `>>> 0` instead. Hit while writing zip external file attributes in `lib/zipWriter.ts`.
38. **Node needs no zip dependency.** `zlib.crc32` (Node 22.2+) and `deflateRawSync` are enough to write a valid archive; `lib/zipWriter.ts` does it in about 100 lines. Set general-purpose bit 11 (`0x0800`) so non-ASCII entry names decode as UTF-8.
39. **`visibility: 'open'` used to be a bypass, not just a label.** `canViewProblem` and `canSubmitToProblem` returned early on it, ahead of the share-code rule. Use `isPublicPracticeProblem` (lib/access.ts), which also demands no share code, no mentor poster and no `mentor_challenge` type. A test fixture that pairs `visibility: 'open'` with a `shareCode` is not a real problem — no create route can produce one.
40. **Named `model`/`models` imports from mongoose break ESM unit tests**: "does not provide an export named 'models'". Reach through the default export, as `models/problem.ts` does. Likewise a type imported as a value (`import mongoose, { Connection }`) breaks under `--experimental-strip-types`; use `import type`.
41. **SQL runs locally, MongoDB does not.** `executeSqlQuery` in `lib/dbSandbox.ts` is sql.js in-process, so SQL verification needs no service. Mongo needs a real server: `SANDBOX_MONGODB_URI`, or mongodb-memory-server (a devDependency, used by the seeder's verifier and the test suites).
42. **A share code uses a reduced alphabet.** `/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/` — no I, L, O, 0 or 1. A fixture code containing one of those is a 404 from `/api/challenges/<code>`, not a bad test.
43. **The fake runner in `scripts/test-api.mjs` echoes stdin** for source containing `PASS_ALL` with no fixture output. That makes it the right stand-in for a seeded-variant probe: the expected output of a case is whatever that student's own input was.
44. **`registerAndLogin` in `scripts/test-api.mjs` returns `{ cookie, me, email, password, profileId }`** — no user id field. Query seeded collections by `problemId` and match on a returned field instead of reconstructing the student's ObjectId.
45. **Anything that executes code goes through `acquireRunnerSlot`**, including work that is not a student submission. Building a seeded variant runs the reference solution for every case in one sandbox, so it takes a slot and answers the same `EXECUTION_BUSY` 503; a unit test for such a path must inject a free-slot stub or it will hang on `executionslots.findOneAndUpdate` with no database.
46. **Keeping identifiers in a similarity comparison defeats it.** Measured on a renamed, reformatted copy: 0.09 with names kept, near 1 with names canonicalised to `ID`. Any plagiarism-style comparison has to be structural (`lib/codeSimilarity.ts`).
47. **The ranking service runs on Python 3.12, not on the system 3.13.** `pyautogen==0.2.35` has no distribution for 3.13, which is what made the suite look unrunnable. On 3.12 every pin in `requirements.txt` and `requirements-dev.txt` installs unchanged:

    ```powershell
    cd ranking-service
    uv venv --python 3.12 .venv312
    uv pip install --python .venv312/Scripts/python.exe -r requirements.txt -r requirements-dev.txt
    ```

    The suite then needs `NODE_ENV=test`: `tests/test_rank_jobs.py` and `tests/test_security.py` raise `RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")` at import time otherwise, which reads as a collection error. With it set, 19 tests pass. No dependency change was needed.
48. **A share code uses no I, L, O, 0 or 1** (gotcha 42): `EXPLAIN2` and `SEEDVAR1` are both invalid. Check a fixture code against the alphabet before blaming the route.
49. **Adding a ranked-export column breaks three expectations**, not one: `scripts/ranked-export.test.mjs`, the CSV probe in `scripts/test-api.mjs`, and the header assertion in `e2e/mentor.spec.ts`.
50. **The assistant has a test seam, `NVIDIA_NIM_URL`.** `scripts/test-api.mjs` points it at the fake services server's `/nim/` route, which records what was sent. In production a non-HTTPS override is ignored. There is no stub for `askNim` itself: the probe exercises the real client against a local endpoint.
51. **`aiRound.enabled` and `seededVariants.enabled` are both off by default** and both gate whole routes. A new per-challenge mode belongs on the Problem as a flag, not inferred from the presence of data.
52. **A live NIM call needs `NVIDIA_API_KEY` in `ranking-service/.env` or the environment.** There is no env file in this worktree, so `agents.score_submission` fails inside the OpenAI client with `OpenAIError: Missing credentials`, not with a configuration error of ours: `agents.py` reads the key with `os.environ.get` and passes `None` straight through, against AGENTS rule 7.
53. **`promptInjection.enabled` owns the challenge's test cases.** `applyChallengeEdit` overwrites `testCases` from `hardenTestCases()` on every edit that leaves the phase on, and bumps `testsVersion`, which makes existing submissions stale. Changing `INJECTION_CORPUS` therefore changes what every enabled challenge grades against at its next edit — and a corpus entry must stay on one line, or stdin grading reads it as several inputs.
54. **Three per-challenge mode flags now exist**, all off by default and all gating whole routes: `seededVariants`, `aiRound`, `promptInjection`. Each is also in `applyChallengeEdit`'s `$set` key list; a new one that is not in that list is silently undeletable through the API.
55. **`requireAuth` re-reads `emailVerified` from the user document**, so a signed test cookie claiming `emailVerified: true` is overridden. To reach a public practice problem in a probe, update the user: `users.updateOne({_id}, {$set: {emailVerified: true}})`. A share-coded challenge needs no verification, which is why the earlier probes did not hit this.
56. **A mentor can only own `postedByRole: 'mentor'` problems** (`ownedProblemFilter`), and `isPublicPracticeProblem` rejects those, so a practice problem with hints belongs to a hiring manager and is edited with `verifiedHmCookie`.
57. **The ranking service requires `NVIDIA_API_KEY` at startup in every environment**, not only in production: `validate_production_environment` raises naming the variable, and `agents.require_nvidia_api_key()` raises `ConfigurationError` on every model path. `llm_config` is still exported for callers that only read the model name; the paths that call the model use `nvidia_llm_config()`.
58. **AutoGen deepcopies `llm_config` for every agent it builds**, so a plain `httpx.Client` in the config raises `TypeError: Please implement __deepcopy__...` and no agent is built. `nim_transport.SharedHttpClient` returns itself from `__deepcopy__` and `__copy__` — copying it would also mean a second rate limiter, which defeats the point.
59. **AutoGen caches model replies on disk by default** (`cache_seed` 41, under `ranking-service/.cache/`). An identical prompt costs no call, so any call-count measurement has to set `cache_seed: None` or it reads low. `tools/measure_model_calls.py` does.
60. **Model calls per submission, measured with a fake client:** the current panel (3 evaluators + judge, `max_round` 6) costs **4** calls; the lean panel (technical + judge, `max_round` 3) costs **2**. At 40 requests a minute that is 10 submissions a minute versus 20. `RANKING_PANEL` selects; the default is unchanged.
61. **`startRankJob` is a reviewer action, so it ignores the ranking backoff** (`submissionsDueForRanking(..., {manual: true})`) and picks up given-up submissions too. The backoff and `MAX_RANKING_ATTEMPTS` govern automatic drains; making a human wait out a backoff they cannot see reads as a broken button.
62. **The deployment lives in `docker-compose.yml`, `Caddyfile`, `Dockerfile`, `ranking-service/Dockerfile`, `.env.example` and `DEPLOY.md`.** Caddy is the only service with published ports (80, 443). No code-execution container runs on the host any more (D-56). `scripts/deployment.test.mjs` fails if either changes.
63. **The app has no `scripts/make-admin.mjs`.** `scripts/seed-dev-accounts.mjs` is dev-only (it guards the target database and uses `example.test` addresses). In production the first admin is promoted by hand in `mongosh`; `DEPLOY.md` step 8 has the exact commands.
64. **Judge0 needed cgroup v1 on the host**, which our hosts cannot provide; that is why it was replaced by E2B (D-56). No kernel flags or privileged containers are needed now.
65. **The ranking service runs one uvicorn worker on purpose.** `nim_transport.py`'s limiter is per process, so a second worker doubles the requests-a-minute the service allows itself.
66. **`readJson(request, maxBytes?)` returns the parsed body OR a `Response`**, not `{ok, data}`. The convention is `const body = await readJson(request); if (body instanceof Response) return body;`. Getting it wrong turns malformed JSON into a 500, and `scripts/test-api.mjs` has a malformed-JSON probe for every route that catches it.
67. **`attemptsStudent` carries graded work from earlier probes**, so any probe asserting exact solve counts for a student needs its own `registerAndLogin` student. And never run a blind string replace over `scripts/test-api.mjs`: cookie expressions repeat across probes.
68. **AutoGen prints agent replies to stdout**, so on Windows a reply containing U+202F dies with `UnicodeEncodeError: 'charmap' codec`. Run any live ranking script with `PYTHONIOENCODING=utf-8 PYTHONUTF8=1`. Inside the Docker image stdout is UTF-8, so this is a Windows-only trap.
69. **Live NIM, measured 2026-12-09:** the full panel gave both sample submissions **77**, failing to separate the O(n) solution from the O(n²) one; the lean panel gave **98** and **78**. 4 calls versus 2, ~22 s versus ~14 s a submission, no 429s. One pair of submissions, so it is a signal and not a verdict; the default is unchanged.
70. **`RANKING_PANEL` defaults to `lean`** (2026-12-09): technical evaluator plus judge, 3 rounds, 2 model calls a submission. `full` is still there by env. Flipping the default means flipping it in three places: `ranking_panel()` in `ranking-service/agents.py`, `.env.example`, and `docker-compose.yml`'s `${RANKING_PANEL:-...}` — plus `ranking-service/tests/test_panel.py`.
71. **The ranking service repairs its own stdout** (`ensure_utf8_stream` in `agents.py`) and runs the panel with `silent=True`, so neither a code page nor a logged submission is possible. Do not re-add printing to the panel path and do not rely on `PYTHONIOENCODING`.
72. **`json.dumps` escapes non-ASCII by default**, so a fixture built with it cannot reproduce an encoding bug. Any test about a character the console cannot encode needs `ensure_ascii=False` and an assertion that the character really is in the fixture — the first version of `tests/test_output_encoding.py` passed against the unfixed code for exactly this reason.
73. **The calibration set lives at `ranking-service/tools/calibration_set.py`** with its expected order, and `tools/run_calibration.py` reports Spearman against it. Treat `EXPECTED_ORDER` as fixed: changing it to improve a correlation destroys the only yardstick there is.
74. **Calibration measurement, 2026-12-09 (live NIM, ten submissions, both panels):** Spearman against the written order — **full 0.806, lean 0.772**. Lean 20 calls / 224 s, full 40 calls / 277 s, no 429s, all ten scored. Both panels put a renamed copy of the best solution at the top (95 and 98) and both rank a submission that crashes on empty input above an off-by-one that passes more tests. The panel is an ordering of plausible work, not a correctness check; the Judge0 gate is what decides correctness.
75. **Ranked order is `{ correctnessTier: -1, aiScore: -1, submittedAt: 1 }`** (`lib/correctnessTier.ts`), and the tier is **derived in the aggregation** (`correctnessTierStage`) rather than trusted on the document, because MongoDB sorts a missing field below every number and one legacy row reorders the page. `listProblemSubmissions` and `exportRankedRows` use `rankedPage()` (aggregate + `Submission.populate`), not `find().sort()`.
76. **Raw AI scores are owner-only.** `publicScoreView` (used by `studentSafeSubmission` and `app/api/stats/student`) removes `aiScore`, `aiRationale` and `aiFlags` and adds `correctnessTierLabel` and `aiScoreBand`. The student keeps `correctnessScore`: their pass rate is their own result.
77. **Panel variance, measured 2026-12-09 (three identical lean runs over the calibration set):** per-submission spread up to **41 points** (one submission scored 59, 100, 100; another 48, 78, 86), and Spearman swung **0.552 to 0.903**. Correctness-first ordering over the same runs: **0.830, 0.939, 0.939**. Never present a panel score as a precise number.
78. **`scripts/backfill-correctness-tier.mjs` writes to the database** and has not been run. It is optional: the aggregation derives the tier anyway.
79. **`npx tsc --noEmit` alone fails on a fresh clone.** `next-env.d.ts` is gitignored (Next generates it) but `tsconfig.json` includes it, and it is what declares the image-import types — so without it the typecheck fails with `TS2307: Cannot find module './lanyard.png'` in `components/ui/lanyard.tsx`. It passed here only because an earlier build had left the file behind. Use **`npm run typecheck`** (`next typegen && tsc --noEmit`); `scripts/gate.mjs` now runs typegen too, and `scripts/lint-ts-config-guard.test.mjs` fails if either stops doing it.
80. **The ranking service needs CPython 3.12, and only the Dockerfile says so.** `pyautogen==0.2.35` publishes no distribution for 3.13, so on a fresh clone `python -m venv` with a 3.13 default interpreter fails at install with `ERROR: No matching distribution found for pyautogen==0.2.35`. The container pins `python:3.12-slim-bookworm` and `scripts/deployment.test.mjs` guards that tag, so the deployed path is safe; a bare-metal venv must be created with `py -3.12 -m venv .venv312`. Recorded in `DEMO.md` prep step 3.


81. **The full seed round-trip e2e fixture must include an executable reference.** The seeder now requires referenceLanguage and referenceSolution; a reversal fixture must also use the actual reversed hidden input. Direct database reads retain the reference solution for grading; student API responses must redact it. The old fixture failed before any test ran; corrected on 2026-12-10, with all 78 e2e tests passing.
82. **`RANKING_SCORE_MODE` is off by default** (D-51). `rubric` makes the ranking service compute the score from 0-4 per-criterion judgments; the model's own `finalScore` is then discarded. The app sends `securityTagged` and `explainScore` for it from `lib/rankingJobs.ts`.
83. **Approving mentors and companies goes through `lib/accountApprovalStore.ts` only** (D-52). A reject needs a reason; a repeat decision is a no-op (`changed: false`); every change writes one `ApprovalAudit` record, which is never updated. The first production admin comes from `npm run admin:create` with `ADMIN_EMAILS`, never from a route.
84. **Ranking at the deadline runs only from the host cron** (D-53): `POST /api/internal/rank-sweep` with `x-tacet-sweep` = `RANK_SWEEP_SECRET`; unset refuses all; Caddy 404s `/api/internal/*`. The app container publishes no port, so the cron uses `docker compose exec -T app node -e "fetch(...)"`. Ranked results are a draft until `Problem.resultsReleasedAt` is set by Release results; every student path that returns a submission must pass it through `withheldUntilRelease` first. Before shipping D-53 to a database that already has ranked challenges, run `scripts/release-existing-ranked.mjs` (DEPLOY.md section 10) or their students lose sight of results.
85. **Library problems in `problems/pilot/` are generated** (D-54). Edit `problems/library-src/<slug>/`, then run `python scripts/problem-library/build.py`; never hand-edit a generated JSON (`--check` and `scripts/problem-library-build.test.mjs` fail on drift). The `library` block in those files is stripped by the seeder schema. Because expected outputs come from the reference, a wrong reference passes its own tests: gradient references are guarded by `scripts/problem-library/gradcheck.py`, and softmax, attention, layer norm, the stemmers, TF-IDF, cosine and the CNN convolution and pooling by hand-computed values and invariants in `scripts/problem-library/knownvalues.py`. The layer 4 business scenarios are checked there too, by hand-worked first cases and brute force. A new reference with a formula worth checking belongs in one of those two lists. Layer 4 sources may use `{{slot}}` with a `variant` block in `problem.json` (D-57); changing a `defaults` value changes the published problem and its hand-worked case. Only `/output/staged-problems/` and `/output/problem-library/` are git-ignored, not all of `output/`.
86. **The test runner seam is `TACET_TEST_RUNNER_URL`** (D-56): loopback only, and HTTPS only when `NODE_ENV=production`, so it cannot send student code anywhere real. The API and e2e harnesses still set a dummy `E2B_API_KEY`, because startup requires one.
87. **`lib/runner` cannot be imported as a directory by the unit-test loader.** Import `./runner/index` / `@/lib/runner/index`, or `ERR_UNSUPPORTED_DIR_IMPORT`.
88. **A busy or failed runner answers before anything is recorded**, so `EXECUTION_BUSY` (503, Retry-After 5) is safe to resend and uses no attempt; `lib/busyRetry.ts` does that in the editor for up to 60 s. `RUNNER_UNAVAILABLE` (503, Retry-After 30) is not auto-retried: E2B is down, unauthorised or misconfigured.
89. **The ranking service runs reference solutions with the E2B Python SDK** (`ranking-service/sandbox.py`, same limits and language commands as `lib/runner`), not through the app. Keep the two in step.
90. **Pure-Python problems stay the rule** although sandboxes now have a modern Python 3, until the owner decides otherwise. The `Not run on Judge0` notes inside generated pilot problems are historical authoring notes, not a current constraint.
91. **Per-IP limits key on `X-Real-IP` only**, through `clientIp` in `lib/clientIp.ts`. Do not read `X-Forwarded-For` for this: `next start` fills it from the socket when it is absent. A request without `X-Real-IP` (dev, or a proxy that does not set it) lands in one shared `unknown` bucket, so any replacement for Caddy must set that header.

### Pac-Man ghost model settings

The ghost transport alone reads the ghost model and thinking settings. Turning
thinking off adds NVIDIA's documented template switch. The local engine
still decides concessions, and the prompt renders the scenario from its
stored template and slots so it preserves units. The manual evaluator uses
streaming for measurement and is outside CI. The production turn still waits
for the full reply.
91. **The original pilot problems are hand-written, but their hardening cases are generated.** Add hidden cases in `scripts/pilot-original/cases.py`, then run `python scripts/pilot-original/build.py`; `--check` runs in the unit suite. The two Rust ones need rustc (`TACET_RUSTC`, `PATH` or `~/.cargo/bin`); without it their checks are skipped, so run them on a machine that has it after editing. Some cases have an empty input or output, which the seeder and the edit route accept and `Problem.create` rejects (`required: true`).
92. **Rust in `tacet-runner` is pinned in `scripts/e2b-template/template.mjs` (`RUST_VERSION`), not taken from apt.** `/usr/local/bin/rustc` links to the toolchain's own binary, because sandbox code runs without `RUSTUP_HOME`. A change there does nothing until the template is rebuilt.
