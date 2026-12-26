# ARCHITECTURE — TACET

**Purpose:** How the system is built: components, data, APIs, auth, grading, and AI pipeline.
**Last updated:** 2026-09-21
**Read this when:** you are changing backend code, adding a route or model, debugging a flow, or onboarding an agent.

> **Source note.** Reconstructed from the project's build history, not from a fresh scan of the repo. Facts I am confident about are stated plainly. Anything path-, field- or name-level that I could not confirm is marked `UNVERIFIED`. Env vars are listed **by name only**. Never paste values into docs.

---

## 1. System overview

```mermaid
flowchart LR
  subgraph Client["Browser (Next.js app)"]
    UI[Landing / Login / Signup]
    APP[App shell: Dashboard · Problem Statements · Profile]
  end

  subgraph Next["Next.js server (App Router API routes)"]
    AUTH[lib/auth.ts<br/>JWT session cookie]
    ROUTES[/api/* routes/]
    GRADE[lib/submissionGrading.ts<br/>correctness gate]
  end

  subgraph Data["Data stores"]
    MONGO[(MongoDB Atlas<br/>DB name: seeby legacy)]
    NEO[(Neo4j Desktop<br/>bolt://127.0.0.1:7687)]
    FILES[[uploads/submissions/]]
  end

  subgraph AI["ranking-service (Python FastAPI)"]
    SEASHELL[Seashell<br/>AutoGen ranking panel]
    SHELLFISH[Shellfish<br/>problem variant generator]
    SANDFLEA[Sand Flea<br/>document extraction]
  end

  E2B[[E2B sandboxes<br/>lib/runner, E2B_API_KEY, no internet]]
  NIM[[NVIDIA NIM<br/>nemotron]]

  UI --> ROUTES
  APP --> ROUTES
  ROUTES --> AUTH
  ROUTES --> MONGO
  ROUTES --> NEO
  ROUTES --> FILES
  ROUTES --> GRADE --> E2B
  ROUTES --> SEASHELL & SHELLFISH & SANDFLEA
  SEASHELL & SHELLFISH & SANDFLEA --> NIM
  SHELLFISH --> E2B
```

## 2. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Web app | Next.js (App Router), TypeScript | Exact Next version `UNVERIFIED` (check `package.json`) |
| Styling | Tailwind CSS v4 | v4 does **not** read `tailwind.config.js` unless linked with `@config`; tokens live in `@theme` in `globals.css` |
| Fonts | `next/font/google`: Bricolage Grotesque (display), Instrument Serif, Geist, Geist Mono | All SIL OFL; no font file is committed. Licence text in `licenses/` |
| Auth | JWT via `jose`, HTTP-only cookie | `lib/auth.ts`, constants in `lib/constants/auth.ts` |
| Primary DB | MongoDB Atlas (Mongoose models) | DB name `seeby` (legacy, do not rename) |
| Graph DB | Neo4j Desktop | Synced from Mongo (e.g. `syncSubmission()`, `lib/graphSync.ts`) |
| AI service | Python FastAPI, AutoGen | `ranking-service/` |
| LLM | NVIDIA NIM `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (Seashell, Shellfish, and the Sand Flea vision fallback, which `NIM_VISION_MODEL` can change) | Earlier local Ollama fallback tested and dropped |
| Code sandbox | E2B (`e2b` SDK, template `tacet-runner`) | `lib/runner` (Python: `ranking-service/sandbox.py`): nine languages plus SQL (`LANGUAGE_COMMANDS`, D-76), one sandbox per submission, internet access off, 5 s per test enforced inside the sandbox, output capped, hard lifetime backstop (D-56) |
| OCR | Tesseract | Fallback before the vision model. On the PATH, or named by `TESSERACT_CMD` |
| Editor | CodeMirror | Student coding UI |
| Landing visuals | Three.js / R3F / Rapier (lanyard), WebGL dither, `DecryptedText` | Landing only |
| Export | `html2canvas` + canvas draws | Wrapped and lanyard card exports |
| QR | `qrcode` npm package | Mentor challenge share-link QR |
| Browser tests | Playwright | Used for verification passes |

## 3. Repository map

`UNVERIFIED` at file level; folders are as referenced in the project history.

| Path | What lives there |
|---|---|
| `app/` | Pages and API routes (App Router). `app/api/**/route.ts` |
| `app/providers.tsx` | `AuthProvider`. Revalidates session on load via `/api/user/profile`; localStorage key `tacet_user` |
| `components/` | UI. `pages/problem-statements.tsx` is the big role-aware page (student, hiring manager, mentor) |
| `components/pages/` | Page-level components (`about-tacet.tsx`, `wrapped-dashboard.tsx`, `profile.tsx`, ...) |
| `components/card-template.tsx` | Lanyard card canvas draw |
| `lib/auth.ts` | `requireAuth()`, session create/clear, JWT sign/verify |
| `lib/constants/auth.ts` | `AUTH_COOKIE_NAME = 'tacet_session'`, `AUTH_STORAGE_KEY = 'tacet_user'` |
| `lib/submissionGrading.ts` | Shared correctness-gate pipeline (normal + auto-promoted submissions) |
| `lib/graphSync.ts` | Mongo → Neo4j sync ("syncing" is the English verb here, not a brand leftover) |
| `lib/email.ts` | **Console-log stub**; no real email |
| `lib/mongo-problem-validator.ts` | `$jsonSchema` validator for the problems collection |
| `lib/mongodb.ts`, `lib/neo4j.ts` | Connection helpers |
| `models/` | Mongoose models |
| `ranking-service/` | `main.py`, `agents.py`, `sand_flea.py` |
| `scripts/` | Verification and seed scripts (many use the legacy `seeby` DB name and `syncin@TEST...` fixtures) |
| `licenses/` | OFL licence text for the display font (`OFL-BricolageGrotesque.txt`). Fonts themselves load through `next/font/google` |
| `uploads/` | Uploaded submission files (`uploads/submissions/`); gitignored |

## 4. Auth and sessions

- **Login:** `POST /api/user/login` verifies credentials, sets `tacet_session` (HttpOnly, SameSite=lax, Secure). Response body is `{ username, role }`. The client stores a display cache in localStorage (`tacet_user`).
- **Never trust the client.** Every route calls `requireAuth()`/`getSession()`. A repo-wide audit found zero routes trusting caller-supplied identity, **except** possibly the community POST route (see Known gaps).
- **Session revalidation:** `AuthProvider` calls `GET /api/user/profile` on load to re-derive role from the server. (`GET /api/user/me` exists but is unused by the provider.)
- **Logout:** `POST /api/user/logout` clears the cookie **and** sets `User.loggedOutAt`. Any token with `iat < loggedOutAt` is rejected, so logout is global across devices.
- **JWT secret:** `JWT_SECRET` env var is required; the hardcoded fallback was removed and the app throws if it is missing.
- **Legacy cookie** `sebby_session` is no longer read. Everyone was logged out once at the rename (expected).
- **Roles:** `student`, `hiring_manager`, `mentor`. Students and mentors carry `collegeId`; hiring managers carry `companyId`.
- **Profile ID prefix:** new IDs `tacet@`, legacy `syncin@`. Parse with `/^(syncin|tacet)@/`.

## 5. Data model

### 5.1 MongoDB (Mongoose)

Collection names below are Mongoose defaults and `UNVERIFIED`. Field lists are what the history confirms; check `models/` for the full schema.

| Model | Key fields / rules |
|---|---|
| **User** | `profileId`, `username`, `role`, `passwordHash` (never returned), `collegeId` (string, e.g. `CAMPUS_DEFAULT`), `collegeName`, `companyId`, `emailVerified`, `loggedOutAt`, profile fields (full name, college, branch, year, skills[], avatarUrl), reset/recovery fields (never returned). **Known smell:** for hiring managers `collegeName` historically held the company name |
| **Company** | `name` (approved), `pendingName` (waits for an admin, shown to no student), `logoUrl`, `website`, `description`. Onboarding required before a hiring manager can post |
| **Problem** | `problemType: 'company' \| 'mentor_challenge'`, `postedByRole: hiring_manager \| mentor`, `format` (open-ended / coding), `gradingMode: 'stdin_stdout' \| 'function_signature'` (default `stdin_stdout`), test cases (hidden ones filtered for students), `templateKind` (`lib/problemTemplates.ts`; missing means algorithm), `aiRound.enabled`, `referenceSolution` (`select:false`), variants + rubric/dataset, `collegeId`/`companyId` scope, and optional `collegeIds[]` targeting for company problems. With no `collegeIds`, any student with the share link can open a coding challenge (MEMORY 104). Validated by `$jsonSchema` |
| **Submission** | Unique index `{problemId, studentId}`. `content` (optional), `fileUrl`, `fileType`, `extractedContent`, per-test-case results, `aiScore` + rationale (absent on gate-failed submissions), sandbox telemetry (time/memory) |
| **DbProblem** | `dbType: 'sql' \| 'mongodb'`, seed data, `expectedResult` and `referenceQuery` (both `select:false`), `collegeId` is a **String**, and optional `collegeIds[]` targeting for company problems |
| **DbSubmission** | Unique index `{problemId, studentId}`. Deterministic grading result. `shortlistedAt` / `shortlistedBy` for the reviewer only |
| **AiRound** | Unique index `{problemId, studentId}`. `stage`, `prompts[]` with `outcome: answered \| failed \| stage_changed` |
| **IntegrityLog** | Unique index `{problemId, studentId}`. Paste, large-paste and focus-loss counts and times, never pasted text. Not read by grading or ranking |
| **ExplainSession** | Unique index `{problemId, studentId}`. One explanation and quiz per code version. `questions` (with keys), `note` and `previous` are `select: false`. Not read by grading or ranking |
| **CodingTest / TestSession** | Server-side start time, `draftCode`, deadline, `autoPromoted` / `autoPromotionReason` |

### 5.2 Neo4j

Problem and submission nodes are synced from Mongo (`syncSubmission()`, plus problem sync in `lib/graphSync.ts`). Full node labels and relationship types are `UNVERIFIED`.

## 6. API surface

This inventory was generated from the current filesystem (`app/api/**/route.ts` and `pages/api/**/*.ts`). “Auth” means the file calls `requireAuth()` or `getSession()`; it does not certify role or ownership checks. Model names are the imported Mongoose models, and all listed file-backed models currently exist under `models/` unless marked inline.

| Methods | Path | Auth | Models touched |
|---|---|---|---|
| PATCH | `/api/admin/company-names/[companyId]` | admin | Company, ApprovalAudit (approve or refuse a new company name) |
| GET | `/api/company/images/[id]` | yes | CompanyImage (a logo or banner, for any signed-in user) |
| GET | `/api/company/me` | company | Company (its own profile) |
| POST | `/api/company/onboard` | company | Company, CompanyImage (creates or edits its own profile; a new name waits for an admin, pictures lose their metadata) |
| GET | `/api/db-problems/[problemId]` | yes | DbProblem |
| GET | `/api/db-problems/[problemId]/seed` | student | DbProblem seed data only |
| POST | `/api/db-problems/[problemId]/mongo-preview` | student | Mongo DbProblem read-only preview |
| POST | `/api/db-problems/create` | yes | Company, DbProblem |
| POST | `/api/db-submissions/create` | yes | DbProblem, DbSubmission |
| GET | `/api/db-submissions/for-problem/[problemId]?page=&pageSize=` | yes | DbProblem, DbSubmission, User (owner only; pageSize ≤ 100) |
| GET | `/api/db-submissions/mine` | yes | DbProblem, DbSubmission |
| GET | `/api/healthcheck` | no | — |
| GET | `/api/problems/[id]` | yes | Problem |
| POST | `/api/problems/create-with-variants` | yes | Company, Problem (written challenges only; coding is refused) |
| POST | `/api/problems/create` | yes | Company, Problem |
| PATCH | `/api/problems/[id]` | yes | Problem, Submission (owner edits a coding challenge; test changes bump testsVersion) |
| POST | `/api/problems/[id]/regrade` | yes | Problem, Submission (owner re-grades stale submissions for ~15 s per call; returns remaining) |
| POST | `/api/problems/verify-tests` | yes | none stored (runs a draft's reference solution against all its cases; per-case results; Run rate limit) |
| GET | `/api/problems/[id]/export` | yes | Problem, Submission, DbProblem, DbSubmission, User (owner only; ranked list as CSV, no code or tests; formula-safe cells) |
| GET | `/api/problems?page=&pageSize=` | yes | DbProblem, DbSubmission, Problem, Submission (an owner's list is paged, pageSize ≤ 100; a student's is not) |
| GET | `/api/colleges` | yes | User (distinct student/mentor college IDs) |
| GET | `/api/stats/mentor` | yes | DbProblem, DbSubmission, Problem, Submission |
| GET | `/api/stats/student` | yes | DbProblem, DbSubmission, Problem, Submission, User |
| POST | `/api/integrity/[problemId]` | student | Problem, DbProblem, IntegrityLog (one paste or focus-loss event; 60 a minute) |
| GET, POST | `/api/explain/[problemId]` | student | Problem, Submission, ExplainSession (POST `explain` runs their code; POST `answer` is taken once; keys never leave the server) |
| POST | `/api/submissions/create` | yes | Problem, Submission, TestSession |
| GET | `/api/submissions/for-problem/[problemId]?page=&pageSize=` | yes | Problem, Submission, User (owner only; ranked page of row fields, pageSize ≤ 100) |
| GET | `/api/submissions/for-problem/[problemId]/[submissionId]` | yes | Problem, Submission, User (owner only; code, per-test results, attempts) |
| PATCH | `/api/submissions/for-problem/[problemId]/[submissionId]/shortlist` | yes | Problem, Submission, DbProblem, DbSubmission, User (owner only; shows or hides one candidate) |
| GET | `/api/submissions/mine` | yes | Submission |
| POST | `/api/submissions/rank/[problemId]` | yes | Problem, RankJob, Submission (starts or joins a background ranking job; 202) |
| GET | `/api/submissions/rank/[problemId]?jobId=` | yes | Problem, RankJob, Submission (job status; polling applies finished results) |
| POST | `/api/submissions/run` | yes | Problem |
| POST | `/api/test-sessions/auto-promote` | yes | TestSession |
| PATCH | `/api/test-sessions/draft` | yes | TestSession |
| POST | `/api/test-sessions/start` | yes | Problem, TestSession |
| POST | `/api/user/forgot-password` | no | User |
| POST | `/api/user/login` | no | User |
| POST | `/api/user/logout` | yes | User |
| GET | `/api/user/me` | yes | — |
| GET / PATCH | `/api/user/profile` | yes | User |
| POST | `/api/user/recover-credentials/request` | no | User |
| POST | `/api/user/recover-credentials/verify` | no | User |
| POST | `/api/user/register` | no | CollegeCommunity, User |
| POST | `/api/user/resend-verification` | session, or an email address in the body | User |
| POST | `/api/user/reset-password` | no | User |
| POST | `/api/user/verify-email` | no | User |
| GET | `/uploads/[...path]` | yes | Submission, Problem (`answers/<submission id>` for reviewers; `submissions/<file name>`) |

`/api/pages-router` does not exist in the current filesystem. The file-backed uploads are written by `/api/submissions/create`, then served by `/uploads/[...path]`; serving requires authentication and applies the existing submission ownership scopes.

For `GET /api/problems`, students receive only `{ id, title, format, companyName, companyLogoUrl, postedAt, visibility, sourceUrl, sourceLicence }`, scoped by verified-email rules for open problems, company targeting, and share-code unlocks for restricted mentor challenges. `GET /api/problems/[id]` and `GET /api/db-problems/[problemId]` apply the same access policy; student responses never include answer keys, hidden tests, rubrics, or dataset internals. Hiring managers remain company-scoped and mentors see only challenges they created.

`DbProblemEditor` loads SQL seed data from `GET /api/db-problems/[problemId]/seed`, which selects only `dbType` and the existing `schemaDefinition` after applying the student visibility scope. It lazily loads `sql.js` and `/sql-wasm.wasm`, creates the browser SQLite database from that exact schema/fixture string, and runs `db.exec(query)` locally. The server-side graded Submit path is unchanged and receives the same `schemaDefinition`, so preview and grading use the same DDL and rows. SQL Run never creates a submission or calls an API route.

Mongo Run remains server-side through `POST /api/db-problems/[problemId]/mongo-preview`, using the existing rejected-operator checks and ephemeral `tmp_eval_*` collection path. It does not create a Submission or DbSubmission and never loads referenceQuery/expectedResult. Both preview routes return `{ success, results, error }` and apply student visibility scope.

DbProblem creation accepts the existing `schemaDefinition` string. The form can populate it from one CSV file (one SQL table: inferred `int|float|date|text` columns plus generated DDL/inserts) or one JSON array (Mongo documents), with a 2 MB / 1,000-row cap, editable inferred types, and a first-10-row preview. Manual seed-definition entry remains available.

DbProblem creation verifies a SQL reference query with the in-process `executeSqlQuery` sql.js sandbox. It no longer depends on the ranking-service HTTP endpoint being reachable during form save; graded student submissions continue through the existing server grading pipeline.

The authenticated shell is a client-side page switcher in `app/page.tsx`. Students have Dashboard and Problem Statements tabs; problem access uses the verified-email rule for open problems and share-code unlocks for restricted mentor challenges.

### ranking-service (FastAPI, internal)

| Endpoint | Purpose |
|---|---|
| `/extract-document` | Sand Flea: PDF/PPTX/DOCX/image → text |
| `/rank` | Seashell scoring, synchronous (kept for compatibility) |
| `/rank-jobs` (POST), `/rank-jobs/{id}` (GET) | Same Seashell scoring as a background job. Jobs live in process memory; after a restart the app marks an unknown job failed and the reviewer ranks again |
| `/read-explanation` | Lists what an explanation says about the code, with the existing technical evaluator. No verdict and no score |
| variant-generation endpoint | Shellfish. Path `UNVERIFIED` |

## 7. Grading pipelines

### 7.1 Coding (stdin/stdout)

```mermaid
sequenceDiagram
  participant S as Student
  participant API as /api/submissions/create
  participant G as submissionGrading.ts
  participant J as E2B sandbox
  participant SS as Seashell
  S->>API: code + language
  API->>G: run all test cases
  G->>J: one sandbox, every test case
  J-->>G: stdout, exit code, time per case
  alt any test fails
    G-->>API: store per-test results, no aiScore
  else all pass
    G->>SS: code + telemetry + rubric
    SS-->>API: score + rationale
  end
  API-->>S: result
```

Runner languages: python, java, c, cpp, rust and sql (SQLite), with their commands in `LANGUAGE_COMMANDS` (`lib/runner/policy.ts`). Java requires `public class Main` (flagged in the UI).

### 7.2 Function-signature grading (Java only)

A generated harness with a hand-rolled JSON parser (sandboxes have no network) deserializes typed inputs, calls the student's function, serializes the return value and compares to `expectedOutput`. Doubles: 1e-6 tolerance. Everything else: exact match.

### 7.3 SQL

Python stdlib `sqlite3`, ephemeral `:memory:` DB seeded per run. Two write-protection layers: keyword/statement blocklist plus `PRAGMA query_only = 1`.

### 7.4 MongoDB queries

Ephemeral `tmp_eval_<id>` collections on the existing Atlas connection, dropped in `finally`. Student input is parsed as JSON filter/pipeline and passed to the native driver, never `eval()`. Dangerous operators such as `$where` are rejected. Optional `SANDBOX_MONGODB_URI` to isolate later.

### 7.5 Principle

**Never trust the LLM's asserted correct output.** Shellfish writes a reference solution and executes it in the sandbox to produce expected outputs. A failing candidate test gets one regeneration, then is dropped.

## 8. AI pipeline

| Agent | Job | Details |
|---|---|---|
| **Seashell** | Rank submissions | AutoGen panel: Technical, Business, Originality, Judge. Technical evaluator uses real sandbox telemetry for coding |
| **Shellfish** | Brief → problem variants | Ingestion + Variant Generator agents; 3 retries then `generationFailed: true` (excluded from assignment); coding test cases via reference solution |
| **Sand Flea** | Document extraction | Direct text → Tesseract OCR → vision model for diagrams |

Variant assignment: `sha256(studentId:problemId)`, first 8 hex chars, mod variant count.

## 9. Environment variables (names only)

`UNVERIFIED` complete list. Confirmed or implied by the code history:

| Name | Used for |
|---|---|
| `MONGODB_URI` | Atlas connection |
| `SANDBOX_MONGODB_URI` | Optional isolated Mongo for query grading (designed, not required) |
| `NEO4J_*` (URI/user/password) | Neo4j connection |
| `JWT_SECRET` | Session signing (required, no fallback) |
| NVIDIA NIM key | Seashell/Shellfish/Sand Flea calls (exact name `UNVERIFIED`) |
| `E2B_API_KEY` (`E2B_TEMPLATE`) | Code-execution sandboxes; required at startup in production and development |
| Ranking-service URL | Next → FastAPI (exact name `UNVERIFIED`) |

## 10. Running locally

```
npm install
npm run build && npm run start      # or npm run dev
# ranking-service: start the FastAPI app from ranking-service/ (exact command UNVERIFIED)
# Neo4j Desktop must be running on bolt://127.0.0.1:7687
```

Test account used in scripts: `syncin@TESTSTUDENT1` (password lives in scripts; do not copy it into docs).

## 11. Known gaps and trade-offs

| Item | Status |
|---|---|
| E2B plan limits (creation rate, concurrent sandboxes) | Paced and queued in `lib/runner`; raise the plan before real load |
| Mongo query grading shares the production cluster | Accepted for now |
| Python and C++ function-signature grading | Not built |
| `lib/email.ts` stub | Open |
| Community POST author identity | Fixed in current route: `authorProfileId` is taken from `session.profileId`; the body only supplies validated `content` (the route has no in-repo callers). |
| HM signup writes company name into `collegeName` | Partly mitigated by `Company` model; cleanup pending |
| Tesseract weak on low-res handwriting | Accepted |
| Shellfish variants still use a uniform "You are the [C-level] at [Company]" opener | Accepted model-quality ceiling |
| Auto-promotion is opportunistic (checked on next API call), not a background job | By design |
| Upload files are local filesystem storage and are not durable across stateless deployments | Open; move to object storage before multi-instance production |
| Upload serving validates path containment, symlinks, ownership, headers, and file signatures | Fixed in the upload hardening commit |

## 12. What to revisit as it grows

1. A larger E2B plan, or a durable queue for grading bursts beyond it.
2. Background jobs (auto-promotion, email) instead of request-time work. Ranking already runs as a background job; a durable queue would survive ranking-service restarts.
3. Isolating query-grading databases.
4. Multi-tenant boundaries per college once more than one college is onboarded.
5. Observability: structured logs, error tracking, per-agent latency and cost.
6. A real migration plan if the DB name `seeby` and `syncin.vercel.app` ever change.
