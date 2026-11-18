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
| `JUDGE0_URL` | Production required | No | Dedicated Judge0-compatible execution endpoint. Production refuses the public development fallback. |
| `NODE_ENV` | Platform-managed | No | Vercel sets production mode for production deployments. |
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
