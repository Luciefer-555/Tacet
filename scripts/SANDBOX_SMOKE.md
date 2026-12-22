# Sandbox smoke checks

These scripts use existing application execution helpers and do not load env files themselves; pass configuration through the process environment (for example `node --env-file=.env.local ...`). Never paste credentials into a log or commit. Run from the repository root.

Obtain approval before running either script against a real service. `--allow` records that explicit operator choice; it does not make a production database safe to test.

```powershell
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow --toolchains
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/mongo-sandbox-smoke.mjs --allow
```

**Build the template first.** The `tacet-runner` template must be built once on the E2B account before the first run, with `node --env-file=.env.local scripts/e2b-template/build.mjs --allow`, and rebuilt whenever `scripts/e2b-template/template.mjs` changes. Rust is pinned to **1.100.1** there (`RUST_VERSION`, installed by rustup, minimal profile); to upgrade, change the version, rebuild with the same command and run the smoke check again. A rebuild replaces `tacet-runner` for every app that uses it. Without it every check fails (the runner logs a `misconfigured` error and does not retry).

`e2b-smoke.mjs` needs `E2B_API_KEY` and creates real, billed E2B sandboxes from the `tacet-runner` template (`--template base` shows E2B's default template instead). It checks a pass, a wrong answer, a runtime error, an infinite loop (must time out at 5 s), a compile error, a 1 MiB output flood (must hit the output cap), a network probe (must print `BLOCKED`, so a crash or time-out cannot pass as isolation; E2B's firewall accepts a TCP connection and then passes nothing, so the probe counts only bytes that come back from HTTP, TLS and DNS requests to 1.1.1.1 and a name lookup), one program in each of python, c, cpp, java, rust and sql, and three pilot problems (one Python, two Rust), each run as a whole submission in one sandbox. `--toolchains` also prints the compiler versions the template has. `--network-control` (off by default, used only by this script; the runner never turns internet access on) creates one extra sandbox with internet access and requires the same probe to receive data there; the `network-blocked` result only counts when that control received data. It reports the time of each check and an estimated cost per submission from per-second rates you can override (`E2B_USD_PER_VCPU_SECOND`, `E2B_USD_PER_GIB_SECOND`); check them against E2B's pricing page. No bytes coming back is evidence of blocking, not a proof of E2B's network policy.

The Mongo script requires `SANDBOX_MONGODB_URI` with a dedicated sandbox database/user. It uses `gradeMongoQuery`, which creates and removes temporary fixture collections. Supply `MONGODB_URI` only through the environment when checking separation from the application database; the helper rejects a matching database or username. Test with authenticated Mongo before declaring deployment readiness. The script also executes SQL through the application's in-process sql.js helper and confirms separate runs do not retain a table. SQL challenge grading does not use E2B.

Output contains only fixed check names and PASS/FAIL. Provider errors, connection strings, student data and reference answers are not printed. Exit 1 means missing configuration or failed evidence; missing services are never counted as passes. Both scripts are opt-in and are not invoked by the unit suite.
