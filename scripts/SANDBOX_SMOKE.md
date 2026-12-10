# Sandbox smoke checks

These scripts use existing application execution helpers and do not load env files. Supply configuration through the process environment. Never paste credentials into a log or commit. Run from the repository root.

Obtain approval before running either script against a real service. `--allow` records that explicit operator choice; it does not make a production database safe to test.

```powershell
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/judge0-smoke.mjs --allow
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/mongo-sandbox-smoke.mjs --allow
```

Judge0 requires `JUDGE0_URL` to be the submission endpoint including `/submissions?wait=true`, matching `executeSnippet`, plus `JUDGE0_AUTH_TOKEN` for an authenticated deployment. The current compose file provides only a base URL; that discrepancy requires correction in the deployment step. No public endpoint fallback is used by this script. It submits Python and Rust success cases, an infinite loop, a 256 MiB allocation against the application's 128000 KiB limit, and a TCP connection attempt to 1.1.1.1:443 with networking disabled. A compile error, unrelated crash or timeout cannot pass as network isolation. The memory probe requires a caught MemoryError, so a worker that kills instead of raising fails conservatively and needs investigation.

An unreachable probe destination can also produce a blocked connection. This is evidence of one denied attempt, not proof of host firewall policy. Inspect the worker's isolated network and repeat on the deployment host. After all probes pass, the script verifies both authored Rust problems using the seeder's existing `verifySeedReference`, without writing application data or printing answer keys. The regular seeder already requires successful verification before applying these problems.

The Mongo script requires `SANDBOX_MONGODB_URI` with a dedicated sandbox database/user. It uses `gradeMongoQuery`, which creates and removes temporary fixture collections. Supply `MONGODB_URI` only through the environment when checking separation from the application database; the helper rejects a matching database or username. Test with authenticated Mongo before declaring deployment readiness. The script also executes SQL through the application's in-process sql.js helper and confirms separate runs do not retain a table. SQL does not run through Judge0.

Output contains only fixed check names and PASS/FAIL. Provider errors, connection strings, student data and reference answers are not printed. Exit 1 means missing configuration or failed evidence; missing services are never counted as passes. Both scripts are opt-in and are not invoked by the unit suite.
