# Secrets and configuration audit

**Scope:** local working tree and reachable Git history, excluding `.env` files, `node_modules`, `.next`, `ranking-service/venv`, generated artifacts, and binaries. Secret-like matches are recorded only as file/line/category; values are intentionally omitted. `.env.local` was not opened.

## Findings

| Severity | Finding | Risk / exposure |
|---|---|---|
| High | Development email transport prints the complete email body in `lib/email.ts:49-53`. | Verification/reset links and recovery codes are bearer credentials. Development logs can retain or expose account access tokens. |
| High | `scripts/seed-dev-accounts.mjs:44` prints generated account passwords. | Anyone with terminal/log access can take over seeded accounts; script has no production or database-name guard. |
| High | `scripts/seed-credentials.js:11` hashes a fixed password before writing accounts. | Reusable test credential can be applied to whichever database URI is configured; no environment/database guard was found. |
| High | Login has no rate limiter in `app/api/user/login/route.ts:19-90`. | Public endpoint permits repeated password guesses. Registration and recovery limits do not cover login. |
| Medium | `lib/auth.ts:7-12` only checks that `JWT_SECRET` exists. | Short or obvious placeholder values can sign production sessions and recovery hashes. Cookie flags themselves are sound. |
| Medium | `app/api/user/login/route.ts:88-90` logs the raw caught error. | Driver or downstream errors can include connection details; the user response is generic. |
| Medium | `scripts/neo4j-migrate.ts` logs connection configuration and raw errors (connection setup/logging block). | Connection URIs can embed user information; driver errors can repeat connection details. |
| Medium | Ranking sandbox exception handling in `ranking-service/agents.py:91-92` returns raw exception text in `stderr`; retry paths log raw exception/error output at lines 157, 173, 179, 196-197. | Third-party request errors may contain endpoint or request details; output can be persisted with grading diagnostics. No API key is intentionally logged. |
| Medium | `app/api/user/register/route.ts:58` accepts both `MONGO_URI` and `MONGODB_URI`; `scripts/verify-full-features.mjs:8`, `scripts/test-email-verification.ts:16`, and `scripts/test-mentor-flow.ts:34` also retain the alias. | Configuration ambiguity can cause a different database to be selected than the shared connection helper uses. |
| Medium | Test and verification scripts use credential-shaped literals as fixtures (see paths below). | These are not used by normal application code, but DB-writing scripts can target a configured database unless individually guarded. They must remain test-only. |
| Low | `.gitignore:20-21` ignores `.env*`; `git check-ignore` confirmed `.env` and `.env.local` are ignored. | `.env.example` is intentionally tracked. Ignore rules do not prevent force-adds or historical commits. |

### Credential-shaped matches

These locations contain test, seed, or unit-test fixture values or password hashing calls. No values are reproduced here. Application password hashing call sites use bcryptjs with cost 12 (`app/api/classes/create/route.ts:59`, `app/api/user/register/route.ts:81`, `app/api/user/reset-password/route.ts:49`).

- E2E-only account fixtures: `e2e/support/accounts.ts:14`, `e2e/support/seed.ts:13-14`, `e2e/global-setup.ts:42,45-46`, `e2e/student.spec.ts:55`, `e2e/mentor.spec.ts:276,303,306,349,394,406`.
- Test/API harness fixtures: `scripts/test-api.mjs:52-53,180,343`, `scripts/email-unit.test.mjs:7-8,20`, `scripts/test-registration-security.mjs:8`.
- Verification/test account fixtures and password hashing: `scripts/seed-credentials.js:11`, `scripts/seed-dev-accounts.mjs:44`, `scripts/verify-full-features.mjs:191`, `scripts/verify-frontend.ts:130`, `scripts/verify-auto-promote.mjs:166`, `scripts/test-authz-scoping.ts:8,15`, `scripts/test-email-verification.ts:10`, `scripts/test-file-submission.ts:9,29`, `scripts/test-mentor-flow.ts:10,47`, `scripts/test-ranking-flow.ts:8,15`, `scripts/test-sales-retry.ts:8,26`, `scripts/test-shellfish-multi-domain.ts:8,47`, `scripts/test-submission-flow.ts:8,15`, `scripts/test-variant-flow.ts:18,46`.
- Additional `scripts/test-*.ts/js` fixtures use environment-supplied account passwords; they are not checked into application runtime paths. Treat all `scripts/` DB mutators and verifiers as operator-run tools, not safe defaults.

### Git history

Local history was searched with exact-string diff searches for MongoDB SRV syntax, common provider key prefixes, `JWT_SECRET=` assignments, private-key headers, long Bearer literals, and the fixed password fixture found during source review. The only confirmed credential-shaped historical hit was a test password fixture in commit `edb8618ccd8540e6e5b5bd7e7d4744f9bc4f2668`, in `scripts/seed-credentials.js`, `scripts/test-email-verification.ts`, `scripts/test-file-submission.ts`, `scripts/test-mentor-flow.ts`, `scripts/test-ranking-flow.ts`, `scripts/test-sales-retry.ts`, `scripts/test-shellfish-multi-domain.ts`, `scripts/test-submission-flow.ts`, `scripts/test-variant-flow.ts`, and `scripts/verify-frontend.ts`. These are test/verification fixtures, not application runtime credentials. No confirmed production provider key, private key, Bearer token, or embedded Mongo credential was identified. The search result is not proof that a credential was never committed: patterns can miss encoded, split, or provider-specific secrets. `.env.local` and `.env` are ignored in the current tree; historical tracking was not inferred from ignore status alone.

## Environment-variable inventory

Names below are from static source references. Test-only and operational verification variables are called out separately. “Safe failure” describes current behavior at audit time; required production validation is added in the hardening stages.

| Variable | Use / required status | Missing-value behavior at audit time | `.env.example` |
|---|---|---|---|
| `MONGODB_URI` | Required app database; seed and several operator scripts | App connection helper throws; scripts vary and may fail late | Yes |
| `MONGO_URI` | Legacy alias in registration and three verification scripts | May allow registration to pass precheck while actual connection still requires `MONGODB_URI` | Yes |
| `JWT_SECRET` | Required signing and recovery-code HMAC secret | Auth/HMAC caller throws when needed | Yes |
| `APP_BASE_URL` | Email links; verification scripts | Development uses localhost; non-development email URL generation throws | Yes |
| `RESEND_API_KEY` | Production email provider secret | Production email sending throws; no startup fail-fast | Yes |
| `EMAIL_FROM` | Production email sender identity | Sending throws when email is attempted | Yes |
| `SANDBOX_MONGODB_URI` | Optional isolated database-query grading | Mongo grading fails safely when absent; requires separate URI | Yes |
| `RANKING_SERVICE_SECRET` | Shared app/service authentication secret | Ranking request fails if missing; service rejects request | Yes |
| `NVIDIA_API_KEY` | Ranking-service model provider | LLM calls fail when used; no clear startup validation | Yes |
| `RANKING_SERVICE_URL` | App to ranking-service endpoint | Falls back to localhost | Yes |
| `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD` | Optional graph database connection | Neo4j operations fail when absent/invalid | Yes |
| `NEO4J_DATABASE` | Optional graph database name | Defaults to `neo4j` | Yes |
| `JUDGE0_URL` | Sandbox grading endpoint | Required in every environment; no public fallback, execution fails without it | Yes |
| `NODE_ENV` | Runtime mode, cookie security, throttling | Runtime/platform default | Yes |
| `NEXT_DIST_DIR` | Next.js build directory | Defaults to `.next` | No |
| `REGISTER_RATE_LIMIT_EMAIL_MAX`, `REGISTER_RATE_LIMIT_IP_MAX`, `REGISTER_RATE_LIMIT_WINDOW_MS` | Optional registration throttles | Defaults are used for invalid or absent values | Yes |
| `RESEND_VERIFICATION_RATE_LIMIT_IP_MAX`, `RESEND_VERIFICATION_RATE_LIMIT_WINDOW_MS` | Optional verification resend throttle | Defaults are used | Yes |
| `RESET_PASSWORD_RATE_LIMIT_IP_MAX`, `RESET_PASSWORD_RATE_LIMIT_WINDOW_MS`, `VERIFY_EMAIL_RATE_LIMIT_IP_MAX`, `VERIFY_EMAIL_RATE_LIMIT_WINDOW_MS` | Optional password-reset and email-verification throttles | Defaults are used for invalid or absent values | Yes |
| `BASE_URL`, `OWN_UPLOAD_URL`, `OTHER_UPLOAD_URL`, `OWN_COOKIE`, `OTHER_COOKIE`, `SCOPE_COOKIE`, `LOGO_URL` | Upload verification script inputs | Script-specific skips/errors | Yes |
| `TEST_ACCOUNT_PASSWORD_1`–`TEST_ACCOUNT_PASSWORD_8` | Verification scripts only | Script-specific failure if missing | Yes |
| `TACET_DEV_SEED_PASSWORD` | Optional local dev seeder password override; requires `--set-password`, applies to seeded dev accounts only | Seeder fails if shorter than 12 chars or missing explicit flag | Yes |
| `OLLAMA_MODEL`, `OLLAMA_SYSTEM_PROMPT` | Present in Vercel config; no source reads found | No application behavior found | Yes |
| `PATH`, `SYSTEMROOT`, `TEMP`, `TMP` | Ranking test process environment | Inherited OS values | No |

Dynamic test-harness environment forwarding exists in `e2e/global-setup.ts` and `scripts/test-api.mjs`; their explicit allowlists are inspected in those harnesses. The ranking service reads `NVIDIA_API_KEY`, `JUDGE0_URL`, and `RANKING_SERVICE_SECRET`.

## Account and test-safety review

- `scripts/seed-dev-accounts.mjs` creates random per-run passwords and hashes them with bcrypt cost 12, but audit-time behavior prints each password and has no production check, explicit operator opt-in, or required `_dev`/`_test` database suffix. A configured URI can therefore point at production.
- `e2e/support/accounts.ts` and the E2E setup contain fixed credentials for isolated test accounts. The intended boundary is the test harness and its in-memory Mongo database; audit-time source did not establish a standalone guard preventing a fixture from being reused in a non-test context.
- `scripts/seed-credentials.js` uses a fixed password and writes to whichever `MONGODB_URI` it receives. It lacks production and database-name protection.
- `scripts/test-api.mjs` and E2E setup create MongoMemoryServer URIs. The app connection helper did not reject Atlas URIs in `NODE_ENV=test`; harness safety depended on correctly overriding the environment.

## Hardening priorities

1. Validate production config centrally, enforce JWT secret strength, and prevent Atlas connections in tests.
2. Stop printing email content and generated passwords; remove raw connection/error logging.
3. Guard every seed path and rate-limit login.
4. Remove `MONGO_URI` ambiguity and document deployment secret provisioning/rotation.
