# Classes removal plan for the mentor pilot

Status: Stage 4 complete. The migration was dry-run against `tacet_dev` and reported zero records to change; it was not applied. The `classes` and `classmemberships` collections and their documents remain untouched. The pilot app no longer exposes class routes, UI, models, fields, or class-based access.

## Goal and access rules

Replace class membership as a problem access rule with share-code access while preserving login, owner previews, company/college targeting, challenge scheduling, and the existing student-safe response shapes.

1. **Open problems:** preserve the verified-email rule exactly as it works today in `lib/studentProblemVisibility.ts:7-14` and `lib/scope.ts:58-69`. Do not widen open-problem listing or detail access. The existing submit/run gate also checks email verification (`lib/access.ts:207-210`) and remains unchanged.
2. **Restricted challenges:** a student must have an unlock for the current share code (`ProblemUnlock`) to open, run, draft, start a timed attempt, or submit. A class membership alone will no longer grant access. Company-owned challenges retain company/college targeting as an additional gate: a valid unlock does not bypass `collegeIds` restrictions. Mentor challenges use a separate `problemType: 'mentor_challenge'` value, not `'company'`, so company `collegeIds` targeting and hiring-manager company visibility do not apply to mentor-owned items. Owners keep the existing mentor/company preview and management rules.
3. **Mentors:** a mentor can manage and view results only for challenges they created. Same-college ownership is not sufficient. Company and college scope checks remain in force.
4. **Data safety:** students continue to receive no hidden tests, expected outputs, reference solutions/queries, rubrics, or peer submissions. Share revocation continues to cut off prior unlocks; expiry continues to block new unlocks while existing unlocks retain their current behavior.

## Current class-based access and visibility points

These are the application locations that currently make a class membership, `classId`, or `class_assignment` decision that must be replaced or removed. Line numbers are from the approved trim baseline (`92add86`).

| Area | Current behavior and code | Stage 4 replacement |
| --- | --- | --- |
| Shared problem policy | `lib/access.ts:88-115` treats mentor/class assignments specially; `:101-108` accepts same-college students and relies on a route-level membership check. `lib/access.ts:196-234` checks college, approved membership and share unlock for submit/run/session access. | Keep owner and college checks; require a valid share unlock for students. Remove membership callbacks and use `mentor_challenge` for mentor ownership paths. |
| DB problem policy | `lib/access.ts:309-339` checks approved membership for DB problems without share codes, and routes mentor DB challenges through the class-or-unlock rule. `lib/access.ts:301` includes `classId` in DB access projections. | Require a current unlock for student access to mentor SQL/Mongo challenges; retain company/college targeting and staff-owner policy. |
| Membership lookup | `lib/accessUtils.ts:13-18` queries `ClassMembership.exists({classId, studentId, status:'approved'})`. `lib/challengeWorkspace.ts:14-27` supplies this lookup to the shared submit/access policy. | Remove the model lookup; retain the separate `ProblemUnlock` lookup. |
| Student list scope | `lib/studentProblemVisibility.ts:3-4,32-37` loads approved class IDs and adds same-college class assignments. `app/api/problems/route.ts:26-37,40-64` uses that scope and returns a `className` for standard and DB rows. | Keep the verified-email check for open problems unchanged. Include restricted mentor challenges only for students with a current share unlock; remove class lookup/name fields. Preserve company names, format and safe summary fields. |
| Generic scope builders | `lib/scope.ts:42-55` scopes mentors to their own `class_assignment` records; `:87-97` adds class assignments to student scope. | Scope mentors by `postedBy`/role and their college, without `problemType` or class membership; student scope uses open/company/share rules only. |
| Standard problem detail | `app/api/problems/[id]/route.ts:49-50` checks student access for restricted coding problems through `studentCanAccessProblem`; `lib/access.ts:89-108` handles class assignments in generic visibility. | Apply the share unlock decision consistently to every restricted format and retain response filtering for hidden data. |
| Share-code challenge detail | `app/api/challenges/[code]/route.ts:39,53` applies the same-college audience restriction to mentor/class challenges before opening the code. | Keep this audience/company-college check; remove the class-type predicate when `class_assignment` is retired. |
| Standard submit and run | `app/api/submissions/create/route.ts:213-224` branches between coding and non-coding access; the non-coding branch calls `canSubmitToProblem` with `checkClassMembership`. `app/api/submissions/run/route.ts:82,100` checks `studentCanAccessProblem` and branches on `class_assignment`/mentor grading behavior. | Require an unlock for restricted challenges, keep schedule/language/correctness gates, and preserve the correct grader selection based on format rather than class type. |
| Timed test start and draft | `app/api/test-sessions/start/route.ts:40,58-69,139` uses shared access for coding, but explicitly requires approved membership for non-coding class problems and stores `classId`. `app/api/test-sessions/draft/route.ts:37-38` gates class problems through the same access helper. | Use the share unlock for all restricted formats; remove membership lookup and the session `classId` field. Preserve attempt caps and schedule gates. |
| Timed promotion | `app/api/test-sessions/auto-promote/route.ts:43-58,72-73` accepts a class filter and checks mentor ownership through the Class record; `lib/submissionGrading.ts:320-340` scopes promotion by `classId`. | Keep explicit `problemId` scoping and validate that the caller owns that challenge; remove class filters and class joins. Do not allow an unfiltered promotion. |
| DB detail, SQL seed, Mongo preview | `app/api/db-problems/[problemId]/route.ts:63-66`, `app/api/db-problems/[problemId]/seed/route.ts:35`, and `app/api/db-problems/[problemId]/mongo-preview/route.ts:40` use `canUseDbProblem`, which currently accepts membership for mentor DB problems. | Require current share unlock for student requests; keep safe projections, hidden query/result isolation and schedule checks. |
| DB submission | `app/api/db-submissions/create/route.ts:67` calls `canUseDbProblem` with membership and share lookups. | Require a valid unlock for restricted mentor DB challenges; retain correctness grading, ownership, rate limits and student-only results. |
| Problem creation and metadata | `app/api/problems/create/route.ts:73-75,201,208`, `app/api/problems/create-with-variants/route.ts:154`, and `app/api/db-problems/create/route.ts:148,152` accept/store `classId` and set mentor problems to `class_assignment`. `lib/problemValidation.ts:92` accepts `classId`. | Remove class selection/validation and class assignment enum writes; mentor-created items become restricted share-code challenges with `problemType: 'mentor_challenge'`. Keep dates and submit format fields. Do not apply company `collegeIds` or hiring-manager visibility rules to them. |
| Challenge listing labels and mentor UI | `components/pages/problem-statements.tsx:49,1058,1075-1086,1310,1583-1593,3254-3267` fetches classes, includes `classId` in creation, provides class picker and mentor Classes & Rosters tab. `app/page.tsx:8,53-54` routes to student Classes. | Remove class selector, class tab, class labels and page route; preserve mentor challenge creation/share/ranked results. |
| Class join, administration and overview | The routes under `app/api/classes/` implement class listing and membership operations: `route.ts:10-76`; `create/route.ts:18-88`; `[classId]/join/route.ts:11-106`; `[classId]/requests/route.ts:9-64`; `requests/approve-all/route.ts:9-32`; `requests/[studentId]/approve/route.ts:9-32`; `requests/[studentId]/reject/route.ts:9-41`; `students/[studentId]/overview/route.ts:16-64,115`. Overview checks mentor ownership and approved membership, then returns per-student class activity. | Delete all class endpoints and the per-student class overview. Do not replace this data view with a broad submissions API; staff results remain scoped to the challenge owner. |
| Models and indexes | `models/class.ts:1-19` stores mentor-owned classes; `models/classMembership.ts:3-30` stores membership and its unique class/student index. `models/problem.ts:30,36,98,109`, `models/dbProblem.ts:16,20,88,105`, and `models/testSession.ts:6,26` retain class types/IDs. | Remove Class and ClassMembership models; remove `classId` and the `class_assignment` enum from Problems/DbProblems/TestSession after migrating existing records. Keep `postedByRole:'mentor'`, college/company fields, schedule fields and unlock indexes. |
| Mentor stats and submission grading | `app/api/stats/mentor/route.ts:25-35,54` includes mentor-posted/class-assignment content and class-specific empty-state copy. `lib/submissionGrading.ts:320-340` supports class-based query scope. | Keep mentor stats/ranked results scoped to problems posted by that mentor; remove class wording and class filter. Preserve any `problemId`-based grading scope. |

### Role, company and college boundary notes

- `lib/access.ts:252-268` already limits hiring-manager submission visibility to the manager's company and mentor visibility to the problem's college plus poster identity. Keep these checks in the final rules; the mentor rule must remain poster-specific.
- `lib/scope.ts:34-55,125-135,164-219` contains company and staff list scopes alongside class branches. Remove only class branches. Hiring managers remain company-scoped; company/college targeting and company-onboarding checks are not part of class removal and must remain unchanged.
- Student listing and access for open problems continue to require verified email exactly as in `lib/studentProblemVisibility.ts` and `lib/scope.ts`. Class removal must not weaken this rule or the existing submit/run gate.
- The same-college check for mentor share links is an audience restriction, not class membership; retain it (`app/api/challenges/[code]/route.ts:39`).

## Files and surfaces to remove or update

### Delete

- `app/api/classes/route.ts`, `app/api/classes/create/route.ts`, and all routes under `app/api/classes/[classId]/` (join, request listing/approval/rejection/bulk approval, and student overview).
- `components/classes-hub.tsx`, `components/pages/classes.tsx`.
- `models/class.ts`, `models/classMembership.ts`.
- Class join navigation/page wiring in `app/page.tsx`; class tabs and class/assignment UI in `components/pages/problem-statements.tsx`.
- Class-specific E2E journeys and fixtures in `e2e/mentor.spec.ts`, `e2e/student.spec.ts`, `e2e/support/accounts.ts`, and `e2e/support/seed.ts`; keep and adapt challenge share/access tests.
- `scripts/verify-auto-promote.mjs` and class-specific API/unit probes; keep or replace problem-scoped promotion checks. Update `scripts/ratchet-guard-models.test.mjs` and gate counts if file inventory changes.

### Update rather than blindly delete

- `lib/access.ts`, `lib/accessUtils.ts`, `lib/challengeWorkspace.ts`, `lib/scope.ts`, `lib/studentProblemVisibility.ts`: remove membership access and class-only branches while preserving share unlock, owner, college/company and email-verification rules.
- `app/api/problems/*`, `app/api/submissions/*`, `app/api/db-problems/*`, `app/api/db-submissions/*`, `app/api/test-sessions/*`: remove class fields/checks and ensure every restricted problem type uses the same share unlock policy. Keep owner checks, schedules, grader choice, and safe response projections.
- `models/problem.ts`, `models/dbProblem.ts`, `models/testSession.ts`, `lib/problemValidation.ts`, `lib/submissionGrading.ts`: remove class fields/enums/filters only after the migration and access tests are ready.
- `app/api/stats/mentor/route.ts`, `docs/ARCHITECTURE.md`, `docs/PRD.md`, `.env.example` (only if audit finds a genuinely class-only setting), `scripts/test-api.mjs`, unit specs and `scripts/gate.mjs`: remove class language/fixtures while keeping the expected skipped count aligned with surviving tests.
- `app/page.tsx` may still have a Classes route switch even if the top-bar link is defined elsewhere; Stage 4 must search all imports/labels/routes before removal.

Keep the existing `qrcode` dependency. Move QR generation to the mentor challenge share panel, where it encodes the full share link; remove only the class-code/roster QR UI. Add an E2E or unit assertion that the generated QR encodes the share URL. There are no known class-only environment variables in `.env.example` as of this plan.

## Existing-data migration

1. Before writing or running a migration, inspect configured database targets without printing credentials and run read-only counts for `classes`, `classmemberships`, class-scoped standard problems, and class-scoped DB problems. Report counts per database/collection. If any real Atlas data is present, stop and request approval before running a migration against it. If only development/seed data exists, use dry-run reporting and updated seed fixtures; no backup/reconcile ceremony is needed.
2. Implement an idempotent dry-run-first migration for development/seed data. Do not drop or modify the `classes` or `classmemberships` collections; leave them intact and unused.
3. For every mentor record with `classId` or `problemType:'class_assignment'`, set `visibility:'restricted'`, remove `classId`, and set `problemType:'mentor_challenge'`. Use this explicit value because `'company'` activates company `collegeIds` targeting and hiring-manager visibility rules; mentor-created challenges are owner-scoped by `postedBy`/role and college, not company-owned. Preserve `postedBy`, `postedByRole`, `collegeId`, `opensAt`, `closesAt`, format, graders, and status. Keep company-owned records as `'company'` and preserve their `companyId`/`collegeIds` semantics.
4. Preserve a current, non-revoked `shareCode`; otherwise generate a unique valid code across the union of `problems` and `dbproblems` because `/api/challenges/[code]` looks up both collections. Retry collisions and test a collision across collections. Set migration metadata (`legacyClassMigrationVersion`, migration timestamp) so reruns do not rotate active codes.
5. Do **not** create `ProblemUnlock` records for former class members. Class membership alone must cease granting access. Share links must be delivered through the existing mentor workflow to intended students. Preserve revoked/expired state semantics; do not reactivate a revoked link as part of migration.
6. Validate the dry run before applying it to development/seed data: zero class fields on active problem records after migration; every migrated restricted mentor challenge has one valid current code or intentionally remains unavailable; no cross-collection collisions; all company/college scopes and schedules unchanged; source counts reconcile. Real Atlas data requires a separate explicit approval before any write.

## Tests required before deleting class code

Add these regression tests first, with providers/sandbox execution mocked as existing tests do:

1. A student without an unlock receives the existing generic not-found response for a migrated restricted coding, SQL and Mongo challenge; no detail, schema, expected result, hidden test or reference query leaks.
2. The same student opens the current share code, receives an unlock, then can view/run/submit and see only their own result for each supported challenge type. A different student's submissions and identity remain absent.
3. Approved former class members without a share unlock are denied; membership records do not create implicit access. Revoked code cuts off existing unlocks; expiry blocks new unlocks but preserves existing unlock behavior.
4. An owner mentor can preview/manage/rank only their own challenges. A different mentor, including one in the same college, cannot view, requeue, rank, or inspect submissions for the owner's challenge. Hiring managers remain company-scoped and company-onboarding gates remain active.
5. A share code from a different college or outside `collegeIds` cannot bypass the current audience/college policy. Owner preview remains available according to the existing owner rule.
6. Timed-session start, draft, submit, and auto-promotion remain scoped by problem owner and schedule; class-based promotion is replaced by `problemId`-scoped promotion and unfiltered promotion stays rejected.
7. Student responses across standard, SQL and Mongo routes never contain hidden tests, expected outputs, reference solution/query, rubric internals, staff-only rationale, or peer identities. Staff result responses remain owner-only.
8. The UI no longer shows join/create/manage classes or class assignment controls; mentor challenge create/share/ranked-results and student open/share-code flows remain available.

## Execution order after approval

1. Add the API/unit/E2E tests above and verify expected failures against current class-only fixtures, without relaxing existing assertions. Include a cross-collection share-code collision test and a QR share-link assertion. Preserve the email-verification listing tests.
2. After the read-only database inventory confirms development/seed-only data, implement the idempotent migration with dry-run/report mode. Do not run it against real Atlas data without separate approval. Keep access policy fail-closed during rollout.
3. Switch shared access/listing/detail/submit/session rules to the share-only model; use `mentor_challenge` consistently, keep open-problem verified-email visibility unchanged, and run unit, API and focused E2E tests before removing class endpoints.
4. Remove class UI/routes/models/fields/seeds and class-only test helpers; update docs and gate expectations.
5. Run `npm run check:full`, inspect the complete diff for access widening and hidden-data exposure, validate the development/seed migration report and counts, and only then prepare a pilot release.

Stage 4 completed in order: regression tests, fail-closed share-code access switch, then class UI/routes/models and fields removal with documentation updates. The migration remains dry-run only; no users, classes, or class-membership documents were modified or deleted.
