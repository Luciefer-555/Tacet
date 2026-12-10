# PR #19 human review map

Baseline: remote `main` at `6f16a82`; reviewed head: `feat/seeded-variants` at `a748a80`, 10 December 2026. PR #19 and the remote branch match that head (55 commits ahead of main). This is a navigation map, not a security approval. Later Phase A commits need separate review.

## Access control and auth

- `ba4f465`, `cdd25bb`, `086b7a3` — `lib/access.ts`, `lib/scope.ts`, `lib/challengeWorkspace.ts`, `app/api/challenges/[code]/route.ts`: check that share-code unlocks, ownership and college restrictions hold on direct API requests, including database challenges.
- `0a854c6`, `831a390` — `lib/variantInstances.ts`, `app/api/challenges/[code]/route.ts`: check student-specific instances cannot be fetched or graded as another student's instance.
- `5e90128`, `4e2bf4c` — `app/api/ai-round/[problemId]/stage/route.ts`, `app/api/ai-round/[problemId]/ask/route.ts`, `app/api/hints/[problemId]/route.ts`: check server-side stage transitions and practice-only hints cannot be bypassed with forged requests.
- `8568ff8` — `lib/access.ts`, `scripts/seed-open-problems/index.mjs`: check public practice never overrides mentor/share-code restrictions and the system owner cannot acquire login credentials.

## Secrets and env handling

- `a73f0f9`, `5c04490` — `ranking-service/agents.py`, `ranking-service/main.py`: check missing NVIDIA credentials fail closed and neither student text nor provider output reaches logs.
- `dc4da54` — `ranking-service/nim_transport.py`, `lib/rankingService.ts`: check transport authentication, retries and errors do not disclose credentials or forward them to unexpected hosts.
- `08bb543` — `docker-compose.yml`, `Dockerfile`, `ranking-service/Dockerfile`: inspect variable wiring and build contexts for secret inclusion; the root `.dockerignore` is absent at this head, so inspect broad COPY instructions carefully. Inspect variable names only, never local env files.

## Deployment files

- `08bb543` — `docker-compose.yml`, `Caddyfile`: verify only Caddy publishes ports, worker network isolation is effective, and internal service healthchecks/auth work on the actual host.
- `08bb543` — `Dockerfile`, `ranking-service/Dockerfile`, `DEPLOY.md`: check runtime permissions, Python 3.12, one ranking worker, host cgroup requirements and production configuration before startup.
- `08bb543` — `scripts/backup-mongo.sh`, `DEPLOY.md`: verify credentials are not logged and prove an isolated restore; a successful dump alone is insufficient.

## Student data exposed to companies

- `a3c13fa`, `5cdef68`, `5d22307` — `lib/reviewSubmissions.ts`, `lib/rankedExport.ts`, `app/api/submissions/for-problem/[problemId]/route.ts`, `app/api/submissions/for-problem/[problemId]/[submissionId]/route.ts`: inspect every returned/exported field and ownership check; current review/export paths need the planned blind-review and company-approval work.
- `3370900` — `lib/codeSimilarity.ts`, `lib/reviewSubmissions.ts`: confirm similarity findings stay mentor-only and never influence score or ordering.
- `10a7e68`, `2eb379c` — `lib/portfolio.ts`, `app/api/user/portfolio/route.ts`, `app/api/user/portfolio/export/route.ts`: verify profile privacy defaults, minimum evidence per skill axis, export ownership and absence of stored GitHub credentials.
- `5d22307` — `lib/correctnessTier.ts`, `lib/reviewSubmissions.ts`, `app/api/stats/student/route.ts`: check raw AI scores/rationale are removed at each public boundary; specifically inspect company responses rather than assuming student sanitization covers them.

## Judge0 and ranking paths

- `0c0aa6d`, `831a390` — `lib/codeExecutor.ts`, `lib/executionSlots.ts`, `lib/challengeLanguages.ts`: verify Rust language ID, explicit execution limits, network disabling, response bounds and slot release on failure against real Judge0.
- `c9124ec`, `8568ff8` — `scripts/seed-open-problems/verifyReference.mjs`, `scripts/seed-open-problems/verifyDbReference.mjs`, `lib/dbSandbox.ts`: check reference verification, query allowlists, sandbox-only credentials, temporary collection cleanup and hidden-answer redaction.
- `dc4da54`, `5c04490` — `lib/rankingQueue.ts`, `ranking-service/main.py`, `ranking-service/nim_transport.py`, `ranking-service/agents.py`: check retry ownership, restart loss, concurrency and the 40-call/minute limit; two model calls per lean submission affect queue capacity.
- `5d22307` — `lib/correctnessTier.ts`, `lib/reviewSubmissions.ts`, `lib/rankedExport.ts`: verify correctness tiers dominate AI scores, legacy rows derive tiers, and CSV order matches paginated UI order.

## Lower-priority manual reading: mechanics covered by tests

These may be skipped in the first human pass after the current test gates pass. Tests do not justify skipping any security boundary above or real deployment verification.

- Language labels and starter-template enumeration: `scripts/challenge-languages.test.mjs`.
- Deterministic variant generation: `scripts/seeded-variants.test.mjs`, `scripts/variant-instances.test.mjs`.
- Similarity normalization arithmetic: `scripts/code-similarity.test.mjs` (not the privacy or policy decision).
- CSV quoting and formula escaping: `scripts/ranked-export.test.mjs` (not field selection or ownership).
- Scheduling boundary calculations: `scripts/challenge-schedule.test.mjs`.
- Hint timing and tier mechanics: `scripts/hints.test.mjs` (not practice-only authorization).
- Static lint/type configuration guards: `scripts/lint-ts-config-guard.test.mjs`.
- Routine mentor/student UI flow: `e2e/mentor.spec.ts`, `e2e/student.spec.ts`; these use fake Judge0 and NIM, so they do not prove real execution isolation or model quality.

Historical counts in TACET_STATUS.md describe earlier runs. No fresh test result is implied by this map.
