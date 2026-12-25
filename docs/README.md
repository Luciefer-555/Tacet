# TACET docs

Start here. One line per doc, plus when to read it.

| Doc | What it answers | Read when |
|---|---|---|
| [PRD.md](PRD.md) | What is TACET, for whom, what is built vs planned, how it earns | Explaining the product, choosing what to build, pitching |
| [FLOW.md](FLOW.md) | How each flow works, and how you work with AI agents | Learning the system; before starting any task |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Components, data model, APIs, auth, grading, AI pipeline | Changing backend code; debugging |
| [RULES.md](RULES.md) | Hard rules, conventions, agent rules | Before every coding task |
| [DESIGN.md](DESIGN.md) | Brand, tokens, fonts, components, empty states | Touching UI |
| [TASKS.md](TASKS.md) | Now / Next / Later / Blocked / Done | Picking work; updating status |
| [MEMORY.md](MEMORY.md) | Dense day-one facts and gotchas for agents | Start of every session |
| [DECISIONS.md](DECISIONS.md) | Why we chose what we chose | Before changing something that "looks wrong" |

**Suggested reading order for you:** PRD → FLOW → ARCHITECTURE.

**Suggested prompt opener for any agent:** "Read docs/MEMORY.md and docs/RULES.md first, then do: ..."

**Trust level.** These docs were written from the project history, not a fresh scan of the code. Anything marked `UNVERIFIED` needs checking against the repo (TASKS T-01). Never put secrets in any doc.

## Security tests

- `npm run test:api` defaults to `next dev --webpack`. Set `TEST_API_MODE=prod` to build once with webpack and run the same probes with `next start`. CI uses production mode. Both modes bind to `127.0.0.1` and default to port 3100. Set `TEST_API_PORT` if that port is occupied.
- Both modes use isolated MongoDB test databases and loopback service doubles. Production mode uses OpenSSL (Git for Windows includes it) to create a temporary loopback certificate so the NIM fake meets the app's HTTPS requirement. The Next child trusts that certificate for the run. Real provider credentials are unnecessary.
- `uv pip install --python ranking-service/venv/Scripts/python.exe -r ranking-service/requirements-dev.txt` installs the ranking-service test-only dependencies on Windows (`ranking-service/venv/bin/python` on Unix).
- `npm run test:ranking` runs ranking-service tests through FastAPI's in-process test client; tests use a dummy NVIDIA key and do not make LLM calls.
- The API harness stops both the Next.js process tree and the in-memory MongoDB server in its cleanup path. Do not change it to use `.env.local` or a configured application database.

## Browser end-to-end tests

- Install the browser once with `npx playwright install chromium` (the `@playwright/test` package is already in the project).
- Run `npm run test:e2e`. The suite builds the app first, then starts the production server on `127.0.0.1:3101` with an in-memory MongoDB test database and test-only service configuration; it never reads the configured `MONGODB_URI`. The first run starts slower because it builds, but production mode does not reload during tests.
- The e2e setup starts local fake ranking and code-runner services, and seeds role accounts plus class/problem/submission fixtures. Role specs can import `test`, `expect`, `shot`, and `writeFindings` from `e2e/support/fixtures.ts`; set the `journeyRole` option so diagnostics are grouped correctly.
- E2E screenshots are written to `e2e-artifacts/` in the repository. Playwright output and HTML reports are written under the operating system's temporary `tacet-e2e` directory.

## Development accounts

- Set `MONGODB_URI` in `.env.local` to a development database whose name ends in `_dev` or `_test`, then run `npm run seed:dev -- --allow`.
- The script refuses production, requires the explicit `--allow` flag, and never prints passwords or connection strings. By default it resets the same four accounts with new random passwords. To choose one temporary password for all four accounts, set `TACET_DEV_SEED_PASSWORD` in the shell and pass `--set-password`; use only for local dev accounts and never reuse it for a real account.

## Email delivery

- On Vercel, set `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_BASE_URL` to enable verification, password-reset, and credential-recovery emails. `EMAIL_FROM` must be a sender/domain verified with Resend, and `APP_BASE_URL` must be the deployed app's HTTPS base URL.
- Without a Resend key, production logs a configuration error and sends no email. Development uses the console transport; it prints email content only when `NODE_ENV=development`. Test runs never print links or codes.
- To sign up on your own computer without a Resend key, read the verification link and the Profile ID in the server log. A production build does not contain the code that prints them.
- `APP_BASE_URL` has a localhost fallback only in development. It is never inferred from the request Host header.
- Registration, and asking for a new verification link by email address, are limited by email and IP. Optional `REGISTER_RATE_LIMIT_EMAIL_MAX`, `REGISTER_RATE_LIMIT_IP_MAX`, `REGISTER_RATE_LIMIT_WINDOW_MS`, `RESEND_VERIFICATION_RATE_LIMIT_IP_MAX`, and `RESEND_VERIFICATION_RATE_LIMIT_WINDOW_MS` settings override the defaults (5 per email, 20 per IP per 15 minutes). Using a password-reset token and confirming an email are limited per IP too (100 and 300 per 15 minutes; `RESET_PASSWORD_RATE_LIMIT_*` and `VERIFY_EMAIL_RATE_LIMIT_*`). These limits are bypassed in `NODE_ENV=test` so isolated test runs can create multiple accounts.


## Local demo

`npm run demo:local` starts the whole app on this machine with demo data. See [LOCAL-DEMO.md](LOCAL-DEMO.md).
