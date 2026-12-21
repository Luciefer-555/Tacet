# Deployment secrets and configuration

Configure production values in the Vercel project's encrypted Environment Variables and in the ranking-service host's secret store. Keep production, preview, test, and local credentials separate. Do not paste secret values into tickets, logs, source control, or this document.

## Vercel variable inventory

“Required” means the current production app needs the variable to start or provide the configured feature. `SANDBOX_MONGODB_URI` is required when Mongo query grading is enabled. The ranking service has its own provider-key requirements, noted below.

Code runs in E2B sandboxes (D-56). Every sandbox is created with internet access off and every test case is limited to 5 s inside it; prove both against the real service with `scripts/e2b-smoke.mjs` (the E2B checklist below), not from the code alone.

| Name | Required | Secret | Where to get / purpose |
|---|---|---:|---|
| `MONGODB_URI` | Yes | Yes | Atlas database connection string for the dedicated production app user. |
| `JWT_SECRET` | Yes | Yes | Generate independently with a cryptographically secure random generator; minimum 32 characters, no placeholder text. |
| `APP_BASE_URL` | Yes | No | Public HTTPS origin of the deployed TACET app; used in account email links. |
| `RESEND_API_KEY` | Yes | Yes | Resend dashboard; use a production key and restrict access where supported. |
| `EMAIL_FROM` | Yes | No | Verified sender address/domain in Resend. |
| `RANKING_SERVICE_SECRET` | Yes | Yes | Generate a high-entropy secret; configure the identical value in the app and ranking service. |
| `NEO4J_URI` | Yes | Yes | Production Neo4j endpoint. Treat as secret because a URI can contain credentials. |
| `NEO4J_USER` | Yes | Yes | Dedicated production Neo4j user. |
| `NEO4J_PASSWORD` | Yes | Yes | Password for that production Neo4j user. |
| `NEO4J_DATABASE` | No | No | Graph database name; defaults to `neo4j`. |
| `SANDBOX_MONGODB_URI` | Feature-dependent | Yes | Separate sandbox Atlas database URI; see the permission note below. |
| `RANKING_SERVICE_URL` | No | No | Ranking-service HTTPS endpoint; app defaults to localhost for development. Set the deployed service URL in Vercel. |
| `NVIDIA_API_KEY` | Ranking service | Yes | NVIDIA developer account; set in ranking-service secret store, not necessarily Vercel. |
| `E2B_API_KEY` | Required (production and development) | Yes | E2B dashboard. The app refuses to start without it. Set the same value on the ranking-service host. Server-side only; never `NEXT_PUBLIC_`. |
| `E2B_TEMPLATE` | No | No | Sandbox template; default `tacet-runner` (`scripts/e2b-template/`). |
| `E2B_MAX_SANDBOXES` | No | No | Sandboxes one app instance runs at once; 1-20, default 8. |
| `E2B_QUEUE_MAX` | No | No | Submissions one instance queues for a sandbox; 1-1000, default 100. Over it, students see "busy, retrying". |
| `E2B_CREATE_INTERVAL_MS` | No | No | Minimum gap between sandbox creations per instance; 0-10000, default 1000. |
| `RUNNER_MAX_ACTIVE_REQUESTS` | No | No | Run/Submit requests allowed to run code at once across all app instances; 1-64, default 8. |
| `RUNNER_SLOT_WAIT_MS` | No | No | How long a request waits for a shared slot before answering 503 busy; 0-120000, default 30000. The editor then retries on its own. |
| `RUN_RATE_LIMIT_USER_MAX`, `RUN_RATE_LIMIT_IP_MAX`, `RUN_RATE_LIMIT_WINDOW_MS` | No | No | Run limits; defaults 20 per user and 120 per IP per 60000 ms. Separate from `SUBMISSION_RATE_LIMIT_*` (defaults 10 per user, 60 per IP per minute). |
| `LOGIN_FAILURE_MAX`, `LOGIN_FAILURE_WINDOW_MS`, `LOGIN_IP_MAX`, `LOGIN_IP_WINDOW_MS` | No | No | Login limits. Only failed logins count per account+IP (default 10 per 900000 ms; a success clears them); every attempt counts toward the per-IP ceiling (default 500 per 900000 ms), sized for a lab behind one college NAT. |
| `CHALLENGE_RATE_LIMIT_USER_MAX`, `CHALLENGE_RATE_LIMIT_IP_MAX`, `CHALLENGE_RATE_LIMIT_WINDOW_MS` | No | No | Share-code lookups: default 30 per user and 600 per IP per 900000 ms. |
| `NODE_ENV` | Platform-managed | No | Vercel sets production mode for production deployments. |
| `PILOT_MODE` | No | No | `true` (or `1`) trims the mentor UI to the pilot flow: no Dashboard, coding challenges only, no database-submission tab. Read at request time (no rebuild). The server enforces the creation part: a mentor who calls a problem-creation route for anything but a coding challenge gets 403 `PILOT_MODE` (`lib/pilotMode.ts`). Companies are not limited, and the rest of the flag only hides UI. Class routes were removed from this pilot branch rather than hidden behind this flag. |
| `REGISTER_RATE_LIMIT_EMAIL_MAX` | No | No | Optional registration limit override; defaults to 5. |
| `REGISTER_RATE_LIMIT_IP_MAX` | No | No | Optional registration limit override; defaults to 20. |
| `REGISTER_RATE_LIMIT_WINDOW_MS` | No | No | Optional registration window in milliseconds; defaults to 900000. |
| `RESEND_VERIFICATION_RATE_LIMIT_IP_MAX` | No | No | Optional resend limit override; defaults to 20. |
| `RESEND_VERIFICATION_RATE_LIMIT_WINDOW_MS` | No | No | Optional resend window in milliseconds; defaults to 900000. |
| `RESET_PASSWORD_RATE_LIMIT_IP_MAX`, `RESET_PASSWORD_RATE_LIMIT_WINDOW_MS` | No | No | Password-reset attempts per IP: default 100 per 900000 ms. |
| `VERIFY_EMAIL_RATE_LIMIT_IP_MAX`, `VERIFY_EMAIL_RATE_LIMIT_WINDOW_MS` | No | No | Email-verification attempts per IP: default 300 per 900000 ms, sized for a cohort opening its links behind one college address. |
| `NEXT_DIST_DIR` | No | No | Optional Next.js build-directory override; normally omit. |
| `OLLAMA_MODEL`, `OLLAMA_SYSTEM_PROMPT` | No | No | Legacy Vercel config entries; current source does not read them. |

The `BASE_URL`, upload URLs/cookies, `TEST_ACCOUNT_PASSWORD_1` through `TEST_ACCOUNT_PASSWORD_8`, `TACET_DEV_SEED_PASSWORD`, and `E2E_TEST_MONGODB_URI` variables belong to local verification or test harnesses. Do not configure them in Vercel production. `TACET_TEST_HARNESS=1` is a legacy test flag that production startup rejects; current harnesses use `NODE_ENV=test`. `TACET_DEV_SEED_PASSWORD` applies only to accounts in explicitly allowed `_dev` or `_test` databases, requires `--set-password`, and must never be reused for real accounts. `PATH`, `SYSTEMROOT`, `TEMP`, and `TMP` are inherited operating-system variables, not application secrets.

## Atlas production setup

1. Create a production database separate from development, test, and sandbox data. Use a distinct database name such as `[PLACEHOLDER_PRODUCTION_DB_NAME]`.
2. Create a dedicated app database user with only the permissions the app needs, scoped to the production database. Do not reuse an Atlas admin or local-development account.
3. If Mongo grading is enabled, create a second dedicated user scoped only to `[PLACEHOLDER_SANDBOX_DB_NAME]`. The grading code inserts fixtures and drops temporary collections, so a read-only role cannot currently run it. Use the narrowest write permission that supports those operations; never give this account access to the production app database. Revisit read-only access only after grading is redesigned to avoid writes.
4. Put each connection URI only in the matching Vercel environment variable. Keep the sandbox URI separate from `MONGODB_URI` and the sandbox database on a separate database name.
5. In Atlas Network Access, allow only the deployment's documented outbound addresses or approved private network route. Confirm the current egress addresses with the hosting provider at setup time; avoid broad public access such as `0.0.0.0/0`.
6. Keep local/dev and preview credentials separate from production, and verify that test harnesses use in-memory or local Mongo only. Test mode rejects `mongodb+srv://` URIs.

## Rotation checklist

### JWT signing key

- Generate a new high-entropy `JWT_SECRET` and update the production Vercel value.
- Redeploy/restart the app so every instance uses the new key.
- This invalidates all existing JWT sessions and email verification tokens; users will need to sign in again and any pending verification links will need to be reissued.
- Confirm login and recovery flows, then securely remove the retired key from secret stores.

### MongoDB credentials

- Create a replacement database user/password with the same least-privilege database scope.
- Update `MONGODB_URI` (and separately `SANDBOX_MONGODB_URI` if rotating the sandbox user) in the correct deployment environment.
- Redeploy and confirm app reads/writes and, when enabled, sandbox grading.
- Revoke the old user after successful verification. Avoid putting either URI in deployment logs or shell history.

### Resend key

- Create a replacement API key in Resend and update `RESEND_API_KEY` in Vercel.
- Redeploy, send a controlled verification/reset email, and confirm delivery without logging message content.
- Revoke the old key after verification.

## Incident checklist for a leaked secret

1. Identify the secret type and affected environments without copying the value into the incident record.
2. Revoke or rotate the credential at its issuer immediately; rotate dependent credentials too if they shared a value.
3. Update the secret store and redeploy affected services. For a JWT key, expect global logout; for MongoDB, verify the replacement user is database-scoped.
4. Review provider audit events and application access logs for unexpected use. Preserve relevant evidence while restricting access to it.
5. Remove the secret from the working tree and prevent future logging. If it entered Git history, treat it as compromised even after deleting the file; coordinate any history cleanup with repository owners and collaborators.
6. Record secret type, affected systems, rotation time, verification, and follow-up actions—never the secret value itself.

## Production checklist: E2B (code execution)

Student code runs in E2B sandboxes (D-56). There is no execution server to host.

1. **Key:** create an API key in the E2B dashboard. Put it in `E2B_API_KEY` on the app (Vercel or `.env` on the VM) and on the ranking-service host. Nowhere else: not in a `NEXT_PUBLIC_*` variable, not in a log, not in the repository.
2. **Template:** build `tacet-runner` once per account (`node --env-file=<env file> scripts/e2b-template/build.mjs --allow`), and again whenever `scripts/e2b-template/template.mjs` changes. Set `E2B_TEMPLATE` only if you build it under another name.
3. **Verify after deploy:** `node --env-file=<env file> --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow --toolchains` prints `PASS` for every line, including `network-blocked`, `infinite-loop`, `compile-error` and `output-flood`, plus one pilot problem per language; then Run and Submit from the app.
4. **Capacity:** keep `E2B_MAX_SANDBOXES` × app instances and `RUNNER_MAX_ACTIVE_REQUESTS` within the plan's concurrent-sandbox limit (10-20 on the free plan), leaving room for the ranking service. Creation is paced at `E2B_CREATE_INTERVAL_MS` (default one a second, the free plan's rate).
5. **Data notice:** student code and test inputs are processed by E2B; name it in the pilot's data notice.

## Production checklist: ranking-service host

1. **Always on, one process.** Ranking jobs live in the service's memory: no sleep or scale-to-zero, a single process and replica (no multiple uvicorn workers), and the process must keep running after a response because jobs continue in the background. A restart fails running jobs; mentors then click Rank again.
2. **Environment:** `NODE_ENV=production`, `RANKING_SERVICE_SECRET` (same value as the app), `NVIDIA_API_KEY`, `E2B_API_KEY` (and `E2B_TEMPLATE` if changed). Startup refuses to run without the secret and the NVIDIA key; reference-solution runs refuse to start a sandbox without `E2B_API_KEY`.
3. **Reachability:** HTTPS endpoint reachable from the app; set its URL as `RANKING_SERVICE_URL` in Vercel. Nothing else needs to reach it; every route requires `X-Ranking-Service-Secret`.
4. **Start command and Python version:** still `UNVERIFIED` (MEMORY.md). Confirm them and record them there.
5. **Verify after deploy:** `GET /health` with the secret returns 200 and without it 401; Rank on a test challenge goes from "Ranking in background" to "Ranked N submission(s)".

## App host (Vercel) notes for the pilot

- Submit grades every test case before responding. With 4 cases in parallel and a 5 s wall limit per case, a challenge with many cases needs a function timeout that covers about (cases ÷ 4) × 5 s plus overhead; confirm your plan's function duration limit.
