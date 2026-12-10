# Challenge Workspace Plan

> Historical implementation plan. The share-code workspace is implemented. On the mentor pilot branch, restricted mentor challenges require a current share-code unlock; class membership no longer grants access, and the Classes feature has been removed. See `docs/classes-removal-plan.md` for the approved transition and migration status.

## Current student problem flow

The student work surface is implemented in `app/problem-statements/page.tsx` and `components/pages/problem-statements.tsx`. Students enter a Mongo ObjectId in the `#problemId` field. The page requests `/api/problems/[id]` for a student-safe problem detail, then renders the coding editor and Run/Submit controls in the same page. SQL and MongoDB questions use `components/db-problem-editor.tsx` and separate DB submission routes. Students can also browse problem summaries from `GET /api/problems`; the student projection includes the problem `id`, title, format, company/class names, and posting date.

Student list and detail scoping is implemented by `lib/studentProblemVisibility.ts`. Approved class memberships supply allowed class IDs; company problems use their college targeting rules. `/api/problems/[id]` applies this scope and returns an allowlisted projection with hidden standard test cases removed. However, the existing `/api/submissions/run` route fetches by raw ID and only checks the hosting college for mentor/class-assignment work; it does not enforce approved membership for every class-scoped run. `/api/submissions/create` checks approved membership when `classId` exists, but several adjacent routes also accept problem IDs. Stage 1 must use one server-side access decision across detail, run, submit, timed-test start, and draft save. Unknown or unauthorized student reads should remain indistinguishable as 404 where specified.

## Problem creation and sharing UI

Problem creation lives inside `components/pages/problem-statements.tsx`; persistence is `POST /api/problems/create`. A coding problem currently stores one `language` selected from Python, Java, C, or C++, plus either stdin/stdout `testCases` or Java-only `function_signature` metadata (`functionName`, parameters, return type, and `functionTestCases`). The function-signature grader builds a Java harness in `lib/function-grading/java-harness-template.ts`. Mentor assignments can reference an owned class; hiring-manager problems are scoped to the manager’s company and optional college targets. Creation returns the new ObjectId and the UI displays/copies that ID. There is no challenge-link or share-code UI today.

Stage 2 should add enabled-language checkboxes and per-language starter templates to the coding form while preserving old single-language records. Function-signature mode must remain Java-only until another language has a matching harness. The owner share panel belongs in the existing creator-owned problem list/detail view, beside the existing copy-ID and submission inspection actions; it must call owner-scoped APIs rather than infer authority from the displayed ID.

## Existing editor and package choices

`package.json` already includes `@uiw/react-codemirror`, `@codemirror/lang-java`, `@codemirror/lang-python`, and `react-resizable-panels`. The current editor is CodeMirror; Monaco is not installed. No Markdown renderer such as `react-markdown` is installed. The challenge workspace can reuse CodeMirror and the existing resizable-panels dependency. Adding `react-markdown` is the smallest missing package for problem descriptions; it would add client bundle weight, so render it only in the problem-description pane and keep the editor/test panel independent. No Monaco migration is proposed.

## Run, submit, and timed-test behavior

`POST /api/submissions/run` executes visible test cases and returns per-case output without writing a submission. Both the app and ranking service now call Judge0 with explicit CPU, wall-time, memory, process, file-size, and network-disabled settings; the app also caps request and returned-output sizes. Current Judge0 language IDs are Python 71, Java 62, C 50, and C++ 54. Production must use a controlled Judge0 instance configured with server-side maximum limits and verify those settings before launch. Java function-signature Run uses the existing Java harness and type-aware output comparison.

`POST /api/submissions/create` is the existing graded submission pipeline. It enforces open status, class membership where `classId` is set, timed-test deadlines, eligibility/duplicate rules, correctness grading, and then preserves the existing AI-ranking path for passing submissions. The new workspace should call this route so ranking remains unchanged. Timed-test state is held in `TestSession`; `/api/test-sessions/start` is server-timed and idempotent, and `/api/test-sessions/draft` saves a draft only for an active session. The workspace’s per-language drafts can be keyed by problem and language in browser storage; any server-backed draft path must share the same access helper as run/submit.

## E2E fixtures and affected specs

`e2e/support/accounts.ts` contains fixed ObjectIds in `e2eIds`; `e2e/support/seed.ts` seeds the class assignment and company problem. `e2e/student.spec.ts` opens the seeded mentor coding problem by raw `e2eIds.mentorProblem` and separately uses the seeded public DB problem. Preserve the DB-problem path and keep a class-member coding path. Add a fixed share code to the seeded shareable coding problem and test the new non-class link path independently. `e2e/mentor.spec.ts` creates a coding assignment through the UI, captures its returned ID, and verifies a student submission is visible; extend it to verify owner share controls and code/link behavior. E2E database reset and service fakes are centralized in `e2e/global-setup.ts` and `e2e/support/seed.ts`/`fakes.ts`; no test runs are permitted for this task by the supplied instructions.

## Security risks ranked

1. **IDOR and class-scope bypass:** raw IDs are accepted by detail/run/submit/session routes. Centralize access as approved class membership or a recorded per-student unlock, and call it server-side for every path.
2. **Answer-key disclosure:** student-safe projections must exclude hidden cases, expected values, reference solutions, variants not assigned to the student, and all other problems’ codes. Keep answer-key fields `select: false` and add explicit response allowlists.
3. **Share-code guessing and lifecycle races:** use an 8-character unambiguous alphabet, cryptographically random generation, unique index, collision retry, and per-user/IP rate limits with hashed limiter keys. Lazy code creation must be idempotent and collision-safe.
4. **Owner authorization errors:** every share-management operation must scope by both problem ID and authenticated owner/role; same-college membership alone is insufficient.
5. **Expiry/revocation and unlock semantics:** expiry blocks new unlocks but preserves existing access. Revocation invalidates existing code-based unlocks while approved class membership remains valid; all workspace endpoints use the same access decision and generic 404 response.
6. **Open redirects and brute-force response leaks:** only accept same-origin `/challenge/<code>` return paths; unknown, expired, revoked, and otherwise unavailable codes return the same 404 body.
7. **Sandbox abuse and language tampering:** enforce the language allowlist/enabled-language check and fixed Judge0 resource limits server-side. Production still needs a controlled Judge0 instance with server-side maximum limits and a deployment verification of its network-isolation configuration.

## Planned data and access decisions

Coding problems gain `shareCode`, `shareExpiresAt`, `shareRevokedAt`, `enabledLanguages`, and per-language `starterCode`. A unique sparse index protects codes. Existing owner problems receive a code lazily the first time an owner views share settings; generation retries collisions and must not overwrite a valid existing code. A per-user unlock stores `{ userId, problemId, unlockedAt, shareCode }` with a unique `{ userId, problemId }` index. Expiry blocks new unlocks only; existing unlocks remain valid after expiry. Revocation invalidates existing share-code unlocks, including problem, run, submit, and draft access. Unlocks are bound to the code that granted access so regenerating a code cannot restore grants from the revoked code. Approved class membership remains an independent access path.

## Implementation sequence

1. Stage 0: commit this investigation plan.
2. Stage 1: add code generation/access helpers, schema/indexes, unlock records, owner share APIs, student code lookup, and apply shared access checks to detail/run/submit/test-session/draft routes.
3. Stage 2: extend the creator form and owned-problem share controls.
4. Stage 3: add `/challenge/[code]`, student open-by-code, responsive resizable workspace, per-language drafts, run results, and existing submission integration.
5. Stage 4: add pure helper tests, API probes, seeded share code, and E2E coverage for the next authorized test run. Playwright is explicitly not to be run during this task.

## Verification constraints

Do not run `git pull`, `git fetch`, `git push`, Playwright, or any database-writing script. The supplied instructions permit only `npx tsc --noEmit`, `npm run test:email`, and `npm run build` as local verification commands. `npm run test:api` and two Playwright runs are listed for the requester to run later, not for this environment.

The challenge lookup limiter is configurable with `CHALLENGE_RATE_LIMIT_WINDOW_MS` (default 15 minutes), `CHALLENGE_RATE_LIMIT_USER_MAX` (default 30), and `CHALLENGE_RATE_LIMIT_IP_MAX` (default 60). Keys store SHA-256 digests; rate limiting is bypassed only when `NODE_ENV=test`.
