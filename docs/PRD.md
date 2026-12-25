# PRD — TACET

**Purpose:** What TACET is, who it is for, what is built vs planned, and how it makes money.
**Last updated:** 2026-12-19
**Read this when:** you need to explain the product, decide what to build next, or prep a pitch.

> **Source note.** Written from the project history (what has been built and verified so far), not from a fresh read of the repo. Anything I could not confirm is marked `UNVERIFIED`. A coding agent should verify these against the code before they are treated as fact (see TASKS T-01).

---

## 1. One-liner

TACET is a university-partnered platform where companies post **real problems**, students submit solutions, an **AI panel pre-screens and ranks** them against a rubric, and only the top solutions reach the company's hiring team.

Name history: SyncIn → SEBBY → TACET. The logo (a ring of sharp four-point spikes) doubles as a "portal between spaces/times" mark, hence the name.

## 2. Problem

| Who | Pain |
|---|---|
| **Students** | Résumés and campus tests say little about real ability. Interns need ~1 week of ramp-up before they are useful. |
| **Companies** | Campus hiring is noisy. Screening hundreds of applicants for a few interns is expensive. |
| **Colleges** | Placement outcomes and industry links are what they compete on, and they have no proof-of-skill layer. Colleges are partners and pilot hosts today, not customers. |

**Pitch angle (Bengaluru Tech Week):** students prove themselves on real problems *before* the internship starts, which removes most of the ramp-up week.

## 3. Users and roles

| Role | Built? | Scope | What they do |
|---|---|---|---|
| **Student** | Built | College-scoped (`collegeId`) | Solve open problems and restricted challenges unlocked by share code, take timed tests, see own stats |
| **Hiring manager** | Built | Company-scoped (`companyId`) | Sign up with a work email, verify it, wait for approval by an admin, edit the company profile, post problems, view ranked submissions |
| **Mentor** | Built | Own challenges in their college | Create restricted challenges, share a link/code, and review ranked submissions for challenges they created |
| **College admin / HOD** | **Planned** | College-wide | See participation, top students, active companies. Not a revenue feature: colleges come later as a paying segment. `/api/admin/pilot-metrics` exists as an API only, with no dashboard UI |

Accounts use a **Profile ID**: new ones are `tacet@XXX000`, legacy ones are `syncin@XXX000` (both valid).

## 4. Core loop

```
Company/mentor posts problem -> student submits -> (coding: correctness gate) -> AI ranks -> hiring team sees top solutions
```

Only submissions that pass the correctness gate (coding) reach AI ranking. Database problems are graded deterministically and do **not** go through the AI ranker.

## 5. Feature inventory

Status: **Built** = implemented and verified at least once end to end. **Partial** = works with known gaps. **Planned** = not started.

### Problems and submissions

| Feature | Status | Notes |
|---|---|---|
| Open-ended problems (text/file answer) | Built | Ranked by Seashell |
| Coding problems, stdin/stdout grading | Built | Python, Java, C, C++ and Rust via Judge0 (`lib/challengeLanguages.ts`). Rust is tested against a fake Judge0 only |
| Coding problems, function-signature grading (LeetCode-style) | **Partial** | Java only. Python/C++ not built |
| SQL problems | Built | Separate `DbProblem`/`DbSubmission` system, sqlite in-memory |
| MongoDB query problems | Built | Ephemeral collections on the app's Atlas cluster (see risks) |
| Run (visible tests) vs Submit (all tests) | Built | Run writes nothing to the DB |
| Correctness gate before AI ranking | Built | Failed submissions stored with per-test results, never scored by AI |
| File-upload submissions (PDF/PPTX/DOCX/image) | Built | Sand Flea extraction (text → OCR → vision model) |
| Problem variants from a hiring-manager brief | Built | Shellfish; one rubric, several framings; SHA-256 based assignment |
| Three-step "Add Problem" form (title and template, who and when, review) | Built | Shared by hiring managers and mentors |
| Problem list endpoint scoped to own company/mentor challenges | Built | Merges `Problem` and `DbProblem`; open student visibility retains verified-email checks |

| Mentor share-code challenges | Built | Restricted to the creator; students unlock through the challenge link/code |

### Timed tests

| Feature | Status | Notes |
|---|---|---|
| Timed coding tests | Built | Server-side clock, autosave, auto-submit |
| Auto-promotion of last draft after dropped connection | Built | Flagged `autoPromoted` in UI |

### Accounts and trust

| Feature | Status | Notes |
|---|---|---|
| Signup/login with JWT session cookie | Built | Cookie `tacet_session` |
| Server-side logout (revokes all sessions) | Built | `loggedOutAt` check against token `iat` |
| Hiring-manager and mentor email verification | **Partial** | Flow works; `lib/email.ts` uses a console-log transport unless `RESEND_API_KEY` is set. The Resend path has never sent a real email |
| Company onboarding gate | Built | Enforced on all problem-creation routes |
| Profile page (name, college, branch, year, skills, avatar) | Built | |
| Password reset / recovery | `UNVERIFIED` | Pages exist (`forgot-password`, `recover-credentials`); depth of backend not checked |

### Stats and presentation

| Feature | Status | Notes |
|---|---|---|
| Role-based stats dashboard | Built | `/api/stats/{student,mentor}`; a company's dashboard is its list of challenges; honest "calibrating" state |
| Student persona card | Built | From real submission behavior; needs 2+ submissions |
| Shareable card / export image | Built | Canvas-based; lanyard card and Wrapped export |
| Landing page (dither background, 3D lanyard, splash video) | Built | Dark theme, separate from the app |
| App shell (warm cream theme) | Built | Dashboard, Problem Statements, Profile |

### Built since the first version of this document

Each row was checked against the code on `main` (route, library and UI component all exist). "Built" here means the code is present and wired; it does not mean it has run against live Judge0, NVIDIA or a deployment (see `TACET_STATUS.md`, "Verified for real, versus tested against fakes").

| Feature | Status | Where |
|---|---|---|
| Explain-your-code | Built | `lib/quiz/`, `lib/explainStore.ts`, `/api/explain/[problemId]`, `ExplainYourCodePanel`, `QuizNote` in the submission detail (D-69) |
| Code similarity flagging | Built | `lib/codeSimilarity.ts`, `lib/similarityStore.ts`, `/api/problems/[id]/similarity`, `SimilarityPanel` |
| AI-assisted round with prompt log | Built | `lib/aiRound.ts`, `/api/ai-round/[problemId]`, `/api/problems/[id]/ai-round`, `AiRoundPanel`, `AiPromptLogPanel` |
| Prompt-injection challenge | Built | `lib/promptInjection.ts`, `/api/injection/[problemId]`, `/api/problems/[id]/injection`, `InjectionAttackPanel`, `InjectionAttemptsPanel` |
| Ranked list CSV export | Built | `lib/rankedExport.ts`, `/api/problems/[id]/export`, linked from `problem-statements.tsx` |
| Student portfolio export | Built | `lib/portfolio.ts`, `POST /api/user/portfolio/export`, `/portfolio` page. A downloaded git repository; nothing is pushed to GitHub |
| Pilot problem set | Built as files | 16 JSON files in `problems/pilot/`. Whether they are seeded into any database is not verified |

### Not built yet

| Feature | Why it matters |
|---|---|
| **College/HOD dashboard** | Colleges have no view of participation. Needed before colleges become a paying segment, not before the pilot. The admin pilot-metrics endpoint exists with no UI |
| **Company shortlist UI** | The shortlist API exists (`POST .../shortlist`, blind-review reveal in `lib/blindReview.ts`), but no component calls it. The loop still ends at "ranked" in the UI. The ranked CSV export is the only way to take the top-N out |
| **Ranking transparency for students** | Students never receive `aiRationale` (asserted by an API probe in `scripts/test-api.mjs`) |
| **Public student proof pages** | Portfolio is a private download. No public route was found |
| **More languages** (JS, TS, Go, Kotlin, C#) | Judge0 supports them; needs IDs, templates, allowlist changes. Python, Java, C, C++ and Rust are done |
| **Live email delivery** | `lib/email.ts` has a Resend transport, used only when `RESEND_API_KEY` is set and `NODE_ENV` is not `test`. No real message has been sent |

`UNVERIFIED:` whether demo/seed data and empty states are good enough for a live demo, and whether a landing-page "proof" section exists. Neither was checked in this pass.

## 6. Business model

**Companies pay per challenge.** **Students are free.** **Colleges come later** as a separate paying segment, once there is placement data to show them. Colleges host the pilot and supply students and mentors; they are not billed in the pilot.

Implication: the revenue-critical surfaces are company-side, namely posting a challenge, the ranked list, the shortlist and the export. The HOD dashboard is a later college-segment feature, not the revenue justification.

## 7. Success metrics (proposed, not yet instrumented)

| Metric | Why |
|---|---|
| Active students / total invited (per college) | Adoption |
| Problems posted per active company | Supply |
| Submissions per problem | Demand |
| % submissions passing the correctness gate | Problem difficulty calibration |
| Shortlists made per problem | The loop actually closing |
| Time from post to first shortlist | Hiring-side value |

`UNVERIFIED:` no analytics or event tracking was confirmed in the codebase.

## 8. Scope decisions and non-goals

- **Tech jobs only for now.** Sales, media, bio, consulting, design and finance tracks are deprioritized.
- **Stripped from the old SyncIn:** MCQ prep engine, chat mentor, community feed, collaboration hub, progress tracker, hackathons, resources, assistant chat.
- **Not doing (MVP):** OAuth/SSO (removed the fake buttons), payments in-app, mobile app, proctoring/anti-cheat beyond server-side timers.

## 9. Risks

| Risk | Severity | Note |
|---|---|---|
| Public Judge0 rate limits / shared tenancy | High for production | Self-host before real load |
| Mongo query grading on the production cluster | Medium | `SANDBOX_MONGODB_URI` escape hatch designed, not used |
| Display font licence | Resolved | Melodrame (personal-use) was replaced by Bricolage Grotesque (SIL OFL 1.1, commercial use allowed); licence text in `licenses/OFL-BricolageGrotesque.txt`. See D-50 |
| Email delivery unproven | Medium | Resend transport is wired but has never sent a real message; verification depends on it in production |
| No demo data | Medium | Hurts every live demo |
| Tesseract quality on phone photos | Low | Vision-model fallback covers much of it |
| Single-founder bandwidth | High | Prioritize the company-side shortlist flow |

## 10. Open questions

- Per-challenge price: flat, tiered by candidate volume, or per shortlisted candidate?
- What would a college pay for later, and what does its HOD need to see first? (Ask them.)
- What does IBM (or any company) need to see to post a real problem?
- Where does data live and who owns it (student submissions, company briefs)?
