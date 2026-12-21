# Sandbox smoke checks

These scripts use existing application execution helpers and do not load env files themselves; pass configuration through the process environment (for example `node --env-file=.env.local ...`). Never paste credentials into a log or commit. Run from the repository root.

Obtain approval before running either script against a real service. `--allow` records that explicit operator choice; it does not make a production database safe to test.

```powershell
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow --toolchains
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/mongo-sandbox-smoke.mjs --allow
```

`e2b-smoke.mjs` needs `E2B_API_KEY` and creates real, billed E2B sandboxes from the `tacet-runner` template (`--template base` shows E2B's default template instead). It checks a pass, a wrong answer, a runtime error, an infinite loop (must time out at 5 s), a compile error, a 1 MiB output flood (must hit the output cap), a TCP connection to 1.1.1.1:443 (must print `BLOCKED`, so a crash or time-out cannot pass as isolation), one program in each of python, c, cpp, java, rust and sql, and two pilot problems run as whole submissions in one sandbox. `--toolchains` also prints the compiler versions the template has. It reports the time of each check and an estimated cost per submission from per-second rates you can override (`E2B_USD_PER_VCPU_SECOND`, `E2B_USD_PER_GIB_SECOND`); check them against E2B's pricing page. A blocked connection is evidence of one denied attempt, not a proof of E2B's network policy.

The Mongo script requires `SANDBOX_MONGODB_URI` with a dedicated sandbox database/user. It uses `gradeMongoQuery`, which creates and removes temporary fixture collections. Supply `MONGODB_URI` only through the environment when checking separation from the application database; the helper rejects a matching database or username. Test with authenticated Mongo before declaring deployment readiness. The script also executes SQL through the application's in-process sql.js helper and confirms separate runs do not retain a table. SQL challenge grading does not use E2B.

Output contains only fixed check names and PASS/FAIL. Provider errors, connection strings, student data and reference answers are not printed. Exit 1 means missing configuration or failed evidence; missing services are never counted as passes. Both scripts are opt-in and are not invoked by the unit suite.
