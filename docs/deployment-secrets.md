# Deployment secrets and configuration

Configure production values in the Vercel project's encrypted Environment Variables and in the ranking-service host's secret store. Keep production, preview, test, and local credentials separate. Do not paste secret values into tickets, logs, source control, or this document.

## Vercel variable inventory

“Required” means the current production app needs the variable to start or provide the configured feature. `SANDBOX_MONGODB_URI` is required when Mongo query grading is enabled. The ranking service has its own provider-key requirements, noted below.

`JUDGE0_URL` must point to a dedicated, controlled Judge0 deployment before enabling code execution in production. The application requests `enable_network: false` and resource limits per job, but those request fields do not prove the remote server enforces them; verify the server-side maximums and network isolation directly.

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
| `JUDGE0_URL` | Production required | No | Dedicated Judge0-compatible execution endpoint. Required in every environment; there is no public fallback. |
| `JUDGE0_AUTH_TOKEN` | Production required | Yes | Must equal one of Judge0's `AUTHN_TOKEN` values. Without it, production refuses to execute code. Set the same value on the ranking-service host. |
| `JUDGE0_AUTH_HEADER` | No | No | Header name; defaults to `X-Auth-Token` (Judge0's `AUTHN_HEADER` default). Set only if you change `AUTHN_HEADER`. |
| `JUDGE0_MAX_CONCURRENCY` | No | No | Test cases one Run/Submit sends to Judge0 at once; 1-16, default 4. |
| `JUDGE0_MAX_ACTIVE_REQUESTS` | No | No | Run/Submit requests allowed to use Judge0 at once across all app instances; 1-64, default 8. Over the cap, students see "busy, try again" (503). |
| `RUN_RATE_LIMIT_USER_MAX`, `RUN_RATE_LIMIT_IP_MAX`, `RUN_RATE_LIMIT_WINDOW_MS` | No | No | Run limits; defaults 20 per user and 120 per IP per 60000 ms. Separate from `SUBMISSION_RATE_LIMIT_*` (defaults 10 per user, 60 per IP per minute). |
| `LOGIN_FAILURE_MAX`, `LOGIN_FAILURE_WINDOW_MS`, `LOGIN_IP_MAX`, `LOGIN_IP_WINDOW_MS` | No | No | Login limits. Only failed logins count per account+IP (default 10 per 900000 ms; a success clears them); every attempt counts toward the per-IP ceiling (default 500 per 900000 ms), sized for a lab behind one college NAT. |
| `CHALLENGE_RATE_LIMIT_USER_MAX`, `CHALLENGE_RATE_LIMIT_IP_MAX`, `CHALLENGE_RATE_LIMIT_WINDOW_MS` | No | No | Share-code lookups: default 30 per user and 600 per IP per 900000 ms. |
| `NODE_ENV` | Platform-managed | No | Vercel sets production mode for production deployments. |
| `PILOT_MODE` | No | No | `true` (or `1`) trims the mentor UI to the pilot flow: no Dashboard, coding challenges only, no database-submission tab. Read at request time (no rebuild). It only hides UI; it is not an API authorization rule. Class routes were removed from this pilot branch rather than hidden behind this flag. |
| `REGISTER_RATE_LIMIT_EMAIL_MAX` | No | No | Optional registration limit override; defaults to 5. |
| `REGISTER_RATE_LIMIT_IP_MAX` | No | No | Optional registration limit override; defaults to 20. |
| `REGISTER_RATE_LIMIT_WINDOW_MS` | No | No | Optional registration window in milliseconds; defaults to 900000. |
| `RESEND_VERIFICATION_RATE_LIMIT_IP_MAX` | No | No | Optional resend limit override; defaults to 20. |
| `RESEND_VERIFICATION_RATE_LIMIT_WINDOW_MS` | No | No | Optional resend window in milliseconds; defaults to 900000. |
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

## Production checklist: Judge0 box

Setting names below come from Judge0's `judge0.conf` (master branch). Use the `judge0.conf` shipped with the exact release you install and check each name against it. Generate every secret yourself; never paste one here.

1. **Pin a release** and follow that release's deployment guide, including its host OS requirements.
2. **Authentication:** set `AUTHN_TOKEN` to a long random secret and put the same value in `JUDGE0_AUTH_TOKEN` on Vercel and the ranking-service host. Leave `AUTHN_HEADER` at its default (`X-Auth-Token`) or set `JUDGE0_AUTH_HEADER` to match. Leave `AUTHZ_TOKEN` empty (TACET makes no admin calls).
3. **Wait mode:** `ENABLE_WAIT_RESULT=true`. TACET calls `POST /submissions?wait=true`.
4. **No network:** `ALLOW_ENABLE_NETWORK=false` and `ENABLE_NETWORK=false`, so no submission can turn networking on.
5. **Resource ceilings.** TACET requests these per job (`lib/codeExecutor.ts`, `ranking-service/agents.py`): cpu_time_limit 2 s, cpu_extra_time 0.5 s, wall_time_limit 5 s, memory_limit 128000 KB, stack_limit 64000 KB, max_processes_and_or_threads 32, max_file_size 1024 KB. Set `MAX_CPU_TIME_LIMIT`, `MAX_CPU_EXTRA_TIME`, `MAX_WALL_TIME_LIMIT`, `MAX_MEMORY_LIMIT`, `MAX_STACK_LIMIT`, `MAX_MAX_PROCESSES_AND_OR_THREADS` and `MAX_MAX_FILE_SIZE` so the server enforces a ceiling you choose, no lower than these requests. Confirm on your version what Judge0 does with a request above a maximum.
6. **Turn off what TACET does not use:** `ENABLE_COMPILER_OPTIONS=false`, `ENABLE_COMMAND_LINE_ARGUMENTS=false`, `ENABLE_CALLBACKS=false`, `ENABLE_ADDITIONAL_FILES=false`, `ENABLE_BATCHED_SUBMISSIONS=false`, `ENABLE_SUBMISSION_DELETE=false`. TACET sends only source code, language id, stdin and the limits above.
7. **Capacity:** `MAX_QUEUE_SIZE` at least `JUDGE0_MAX_ACTIVE_REQUESTS` × `JUDGE0_MAX_CONCURRENCY` (32 with defaults), plus headroom for ranking-service test generation. Size `COUNT` (workers) to the host's CPUs.
8. **Its own secrets:** `REDIS_PASSWORD` and `POSTGRES_PASSWORD` (Judge0 requires both), and `SECRET_KEY_BASE`.
9. **Access:** serve it over HTTPS only and firewall everything else. Use `ALLOW_IP` only if the app's and ranking service's outbound IPs are fixed; confirm with each host, since Vercel functions may not have fixed egress. Decide `JUDGE0_TELEMETRY_ENABLE`.
10. **Language ids:** `GET /languages` must list Python 71, Java 62, C 50 and C++ 54, or the app's ids must be updated (see RULES.md "A new coding language").
11. **Verify after deploy:** a request without the token is refused; a program that opens a socket fails; an infinite loop stops near 2 s; a large allocation fails at the memory cap; Run and Submit work from the app.

## Production checklist: ranking-service host

1. **Always on, one process.** Ranking jobs live in the service's memory: no sleep or scale-to-zero, a single process and replica (no multiple uvicorn workers), and the process must keep running after a response because jobs continue in the background. A restart fails running jobs; mentors then click Rank again.
2. **Environment:** `NODE_ENV=production`, `RANKING_SERVICE_SECRET` (same value as the app), `NVIDIA_API_KEY`, `JUDGE0_URL`, `JUDGE0_AUTH_TOKEN` (and `JUDGE0_AUTH_HEADER` if changed). Startup refuses to run without the secret and the NVIDIA key; Judge0 calls refuse to run without the URL and token.
3. **Reachability:** HTTPS endpoint reachable from the app; set its URL as `RANKING_SERVICE_URL` in Vercel. Nothing else needs to reach it; every route requires `X-Ranking-Service-Secret`.
4. **Start command and Python version:** still `UNVERIFIED` (MEMORY.md). Confirm them and record them there.
5. **Verify after deploy:** `GET /health` with the secret returns 200 and without it 401; Rank on a test challenge goes from "Ranking in background" to "Ranked N submission(s)".

## App host (Vercel) notes for the pilot

- Submit grades every test case before responding. With 4 cases in parallel and a 5 s wall limit per case, a challenge with many cases needs a function timeout that covers about (cases ÷ 4) × 5 s plus overhead; confirm your plan's function duration limit.
