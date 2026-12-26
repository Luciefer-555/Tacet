# Deploying TACET on one Ubuntu VM

One host runs the Next.js app, the FastAPI ranking service, Mongo, Neo4j and Caddy for HTTPS on `tacet.co.in`. Student code does not run on the host: every Run and Submit executes in an [E2B](https://e2b.dev) sandbox with internet access off (`docs/DECISIONS.md` D-56).

Written for a fresh **Ubuntu 24.04 LTS** VM with 4 vCPU, 8 GB RAM and 40 GB disk. That is enough for one department: the limits in practice are E2B's plan (about 1 sandbox created a second and 10 to 20 at once on the free plan) and NVIDIA NIM's rate limit, not the box.

Read this through before starting. Steps 1 to 4 prepare the host, 5 to 7 bring the stack up, 8 to 10 are what makes it survivable.

---

## What talks to what

```
internet ──443──▶ caddy ──▶ app ──▶ ranking-service ──▶ api.nvidia.com
                             │
                             ├──▶ mongo        (named volume)
                             ├──▶ neo4j        (named volume)
                             └──▶ E2B API ──▶ one sandbox per submission
                                               (internet access off)
```

Two compose networks:

| Network | Who is on it | Egress |
|---|---|---|
| `edge` | `caddy`, `app` | yes |
| `backend` | `app`, `ranking-service`, `mongo`, `neo4j` | yes — NIM, email and E2B need it |

**Caddy is the only service that publishes a port.** `scripts/deployment.test.mjs` fails if anyone adds a `ports:` line to Mongo, Neo4j or the ranking service, or brings a code-execution container back onto the host.

**Per-IP rate limits depend on the proxy.**

- Every per-IP limit (login, register, resend, recovery, reset-password, verify-email, Run, Submit, share-code lookup, authoring checks, AI assistant) keys on `X-Real-IP` only (`lib/clientIp.ts`). Caddy sets it with `header_up X-Real-IP {remote_host}`.
- A proxy that replaces Caddy (a platform load balancer, nginx, a CDN) must set `X-Real-IP` to the real client address and must overwrite any value the client sends.
- Requests without the header all share one `unknown` bucket, so one client can lock out everyone.

**Where student code goes.** The app (Run, Submit, reference verification) and the ranking service (generated test cases) send code and test input to E2B over HTTPS with `E2B_API_KEY`. Each submission gets one sandbox, created with `allowInternetAccess: false`, reused for all its test cases and killed when grading ends. Each test case is limited to 5 s inside the sandbox; the sandbox itself has a hard lifetime as a backstop. Nothing else about the student is sent: no name, email or ID.

---

## 1. The VM and the DNS record

Point DNS at the VM before you start, because Caddy asks Let's Encrypt for a certificate the first time it runs and that check has to reach this host.

```
A    tacet.co.in      -> <the VM's public IPv4>
A    www.tacet.co.in  -> <the VM's public IPv4>
```

Open only 22, 80 and 443 in the provider's firewall, then on the host:

```bash
sudo apt update && sudo apt upgrade -y
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Verify `dig +short tacet.co.in` returns the VM's address before step 6. Caddy retries, but a wrong record is the usual reason the first start appears to hang.

## 2. Docker

```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo docker run --rm hello-world
```

## 3. The E2B template

Code runs in a custom E2B template, `tacet-runner`, with every toolchain the challenge languages need (Python 3, gcc, g++, a JDK, Rust 1.100.1 through rustup and sqlite3; then, under `/opt/tacet`, Node 26.15.1, TypeScript 7.1.2, Go 1.27.5 and the .NET SDK 10.0.405, with numpy and pandas in a separate virtual environment; all pinned, D-76). It is defined in `scripts/e2b-template/template.mjs`. **Build it once per E2B account before the first run, with `scripts/e2b-template/build.mjs`, and again whenever that file changes.** Until it exists every Run and Submit fails: the app logs `misconfigured` with the build command and does not retry. To upgrade a pinned toolchain, change its version (and checksum) in that file, rebuild with the same command and run the check below. A rebuild replaces the template for every app that uses it. Build it from any machine with the repository and Node 22:

```bash
npm ci
node --env-file=.env scripts/e2b-template/build.mjs --allow
```

Then confirm every language really runs (this creates real sandboxes and is billed; it is never run by CI):

```bash
node --env-file=.env --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow --toolchains --network-control
```

Every line must say `PASS`. The `network-blocked` check passes only when no bytes come back from a real request to an outside host, and `--network-control` creates one extra sandbox with internet access to prove the same probe can receive data; this is evidence of blocking, not proof. To see what E2B's default template has instead, add `--template base`. The host itself needs no kernel flags and no privileged containers.

To check all nine languages through the app's own submit route, on a throwaway database on your machine (one billed sandbox per submission):

```bash
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/language-smoke.mjs --allow --keys .env
```

## 4. The code

```bash
sudo mkdir -p /srv/tacet && sudo chown "$USER":"$USER" /srv/tacet
git clone https://github.com/Luciefer-555/Tacet.git /srv/tacet
cd /srv/tacet
git checkout main
```

## 5. Configuration

```bash
cp .env.example .env
chmod 600 .env
```

Fill `.env`. Generate every secret on this host and never reuse one from development:

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 48   # RANKING_SERVICE_SECRET
openssl rand -base64 48   # RANK_SWEEP_SECRET (the deadline sweep, section 9)
openssl rand -base64 36   # MONGO_ROOT_PASSWORD, NEO4J_PASSWORD (run it once per secret)
```

The values that are not secrets, and must be exactly these for the compose network to resolve:

```
TACET_DOMAIN=tacet.co.in
TACET_ACME_EMAIL=<an address you read>
APP_BASE_URL=https://tacet.co.in
MONGODB_URI=mongodb://<MONGO_ROOT_USER>:<MONGO_ROOT_PASSWORD>@mongo:27017/tacet?authSource=admin
NEO4J_URI=bolt://neo4j:7687
RANKING_SERVICE_URL=http://ranking-service:8001
E2B_TEMPLATE=tacet-runner
NODE_ENV=production
```

`NVIDIA_API_KEY` comes from your NVIDIA developer account, `RESEND_API_KEY` plus a verified `EMAIL_FROM` from Resend, and `E2B_API_KEY` from the E2B dashboard. The app refuses to start in production without `MONGODB_URI`, `JWT_SECRET`, `APP_BASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `RANKING_SERVICE_SECRET`, the three Neo4j variables and `E2B_API_KEY` (in development too, for `E2B_API_KEY`); the ranking service refuses to start without `NVIDIA_API_KEY`. There are no fallbacks on purpose. `E2B_API_KEY` lives only in `.env` on the server (and `.env.local` and `ranking-service/.env` in development); it is never sent to the browser or logged.

Leave `RANKING_PANEL=full` unless the lean panel has been compared on real scores: `full` costs 4 model calls a submission, `lean` costs 2 (see `docs/DECISIONS.md` D-44).

## 6. First start

```bash
cd /srv/tacet
docker compose build            # the app build takes a few minutes
docker compose up -d
docker compose ps
```

Watch Caddy get its certificate:

```bash
docker compose logs -f caddy    # "certificate obtained successfully"; Ctrl-C to stop watching
```

Then check each piece:

```bash
curl -I https://tacet.co.in                                    # 200, and a valid certificate
docker compose exec app node -e "fetch('http://ranking-service:8001/health').then(r=>console.log(r.status))"
```

- [ ] Confirm the proxy sets X-Real-IP (send two requests with different X-Real-IP values, confirm separate rate-limit buckets). Send those two straight to the app, not through the proxy: through the public domain the proxy must overwrite both values, so they must land in the same bucket.

## 7. Code execution

Run the smoke check from step 3 against the production key once more, then open a published challenge as a test student and press Run. A burst of submissions at a deadline is queued, not failed: each app instance runs at most `E2B_MAX_SANDBOXES` sandboxes (default 8) and creates at most one a second (`E2B_CREATE_INTERVAL_MS`), rate-limited creations are retried with backoff, and the editor shows "busy, retrying" and resends on its own while every shared slot is taken. Raise `E2B_MAX_SANDBOXES` and `RUNNER_MAX_ACTIVE_REQUESTS` only after moving to an E2B plan with more concurrent sandboxes.

## 8. The first accounts

Register through the UI at `https://tacet.co.in` — your own account first, then the mentors. A mentor cannot create challenges until an admin approves them, and there is no admin yet, so the first account has to be promoted by hand. There is no script for this on purpose: it is the one privileged write, and it should be deliberate.

This writes to the production database. Take a dump first (step 9), then:

```bash
docker compose exec -it mongo mongosh -u "$MONGO_ROOT_USER" --authenticationDatabase admin tacet
```

```javascript
// Check you are about to change exactly one account, and the right one.
db.users.find({ email: "you@example.com" }, { email: 1, role: 1 })
db.users.updateOne({ email: "you@example.com" }, { $set: { role: "admin", emailVerified: true } })
```

`seeby` is the legacy database name in some environments; `docker compose exec mongo mongosh --eval 'db.adminCommand({listDatabases:1})'` shows which one holds `users`. Do not rename it — see `docs/MEMORY.md`.

Then approve the mentors from the admin UI, not from the shell.

## 9. Backups

The dump script runs on the host and writes a gzipped archive to `BACKUP_DIR`:

```bash
./scripts/backup-mongo.sh
ls -lh /var/backups/tacet
```

Daily at 02:30, in root's crontab (`sudo crontab -e`):

```cron
30 2 * * * cd /srv/tacet && ./scripts/backup-mongo.sh >> /var/log/tacet-backup.log 2>&1
*/5 * * * * cd /srv/tacet && flock -n /tmp/tacet-rank-sweep.lock timeout 240 docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/internal/rank-sweep',{method:'POST',headers:{'x-tacet-sweep':process.env.RANK_SWEEP_SECRET}}).then(r=>{console.log(new Date().toISOString(),r.status);process.exit(r.ok?0:1)},()=>process.exit(1))" >> /var/log/tacet-rank-sweep.log 2>&1
```

### The deadline sweep

The second line ranks challenges automatically once their deadline passes (D-53). Every five minutes it asks the app to:

- poll up to `RANK_SWEEP_BATCH` running ranking jobs (default 3);
- start ranking up to `RANK_SWEEP_BATCH` challenges that have closed;
- email each challenge's owner once, either "ready to review" or "ranking could not finish". The email carries no results.

Ranked results stay a draft until the owner clicks **Release results** on the challenge page. Students see nothing from ranking before that.

**Setup.** Put a fresh secret in `.env` as `RANK_SWEEP_SECRET` (generate it with `openssl rand -base64 48`, section 5), then restart the app so it reads it: `docker compose up -d app`. If `RANK_SWEEP_SECRET` is unset or blank, the app refuses every sweep; nothing is ranked automatically, and mentors can still click Rank submissions.

**Why the line looks like this.** The app container publishes no port, so the host cannot reach it on `127.0.0.1`. The command runs `node` inside the container, which calls the app on its own loopback address. The secret is read from the container's environment, so it never appears on the host's command line or in `ps`. `flock -n` skips a run while the previous one is still going, and `timeout 240` ends a stuck one before the next is due. Overlapping sweeps are harmless anyway: every step is an atomic claim in MongoDB.

**From the internet the route does not exist.** Caddy answers everything that starts with `/api/internal` with a 404 itself, and the app also refuses any sweep request that arrives with the proxy headers Caddy adds. Check once after deploying; this should print a 404:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST "https://$TACET_DOMAIN/api/internal/rank-sweep"
```

Check the odd spellings and a spoofed header too. Every line should print `404`:

```bash
for path in /api/internal/rank-sweep //api/internal/rank-sweep /api//internal/rank-sweep /api/internal//rank-sweep /api/%69nternal/rank-sweep /api/internal/rank%2Dsweep /api%2Finternal/rank-sweep /API/INTERNAL/rank-sweep /api/./internal/rank-sweep '/api/internal;x/rank-sweep' /api/internal%00/rank-sweep; do
  curl -s --path-as-is -o /dev/null -w "%{http_code}  $path\n" -X POST \
    -H 'X-Real-IP: 127.0.0.1' -H 'X-Forwarded-For: 127.0.0.1' "https://$TACET_DOMAIN$path"
done
```

Why this holds: Caddy's `path` matcher is case-insensitive, merges repeated slashes and decodes escapes before it compares, and `header_up X-Real-IP {remote_host}` sets the header on every proxied request, overwriting any value the client sent. This was observed, not only read: the repo's Caddyfile was run unmodified in `caddy:2.8-alpine` in front of a stub that echoed the headers it received. A request sent with `X-Real-IP: 203.0.113.9` (once, twice, and in lower case) and `X-Forwarded-For: 203.0.113.9` reached the stub with Caddy's own client address in both headers; 19 spellings of the sweep path, including all of the above, were answered `404` by Caddy and never reached the stub. The first run found two that did reach it, `/api/internal;x/...` and `/api/internal%00/...`, because the matcher was the exact form `/api/internal /api/internal/*`; it is now the prefix `/api/internal*`, and `scripts/deployment.test.mjs` fails if either the matcher or the `header_up` line changes. If a spelling ever got past the 404, the app still refuses it, because the route rejects any request that carries `X-Real-IP`.

**Run a sweep by hand**, for example to check the secret or to rank straight after a deadline:

```bash
cd /srv/tacet
docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/internal/rank-sweep',{method:'POST',headers:{'x-tacet-sweep':process.env.RANK_SWEEP_SECRET}}).then(async r=>console.log(r.status, await r.text()))"
```

A `200` prints how many jobs were polled and how many challenges were claimed, started and notified. A `401` means the secret is missing or wrong, or the request did not come from inside the container. Each run does a little; run it again to move a ranking on, or wait for the cron.

**A dump on the same disk as the database is not a backup.** Copy `/var/backups/tacet` off this host — `rclone`, `rsync` to another machine, or the provider's object storage — and check once that a dump restores:

```bash
docker compose exec -T mongo mongorestore --archive --gzip --drop \
  --username "$MONGO_ROOT_USER" --authenticationDatabase admin \
  < /var/backups/tacet/tacet-<stamp>.archive.gz
```

`--drop` replaces the collections in the archive. Never run that against a database you have not just dumped.

Neo4j holds only a projection the app can rebuild, so it is not in the backup script; its data still lives in a named volume so a restart does not lose it.

## 10. Updating

```bash
cd /srv/tacet
./scripts/backup-mongo.sh          # before, not after
git pull
docker compose build app ranking-service
docker compose up -d
docker compose logs --tail=50 app
```

Roll back by checking out the previous commit and repeating the last two commands. The named volumes are untouched by a rebuild.

### Before the deploy that ships "results are a draft until released" (D-53)

Until that deploy, ranked results reached students the moment ranking finished. After it, a challenge is a draft until its owner clicks **Release results**, so every challenge ranked before the deploy would suddenly show its students nothing. Release those first, so the deploy hides nothing students could already see. A fresh install has nothing to release: skip this.

It touches only challenges that already have ranked submissions and no release date, never one that was not ranked, and writes one audit record per challenge. It works on the raw collections, so the old version can still be running. Take the backup above first, then:

```bash
cd /srv/tacet
# Dry run: lists the challenges it would release and writes nothing.
docker compose run --rm --no-deps -T \
  -v "$PWD/scripts/release-existing-ranked.mjs:/app/scripts/release-existing-ranked.mjs:ro" \
  app node scripts/release-existing-ranked.mjs
```

Read the list. If every line is a challenge whose results students were meant to see, write it:

```bash
docker compose run --rm --no-deps -T \
  -v "$PWD/scripts/release-existing-ranked.mjs:/app/scripts/release-existing-ranked.mjs:ro" \
  app node scripts/release-existing-ranked.mjs --apply
```

Run it again to confirm: it prints `Nothing to release.` The database is not published to the host, which is why this runs in a one-off container on the compose network; where you can reach the database directly, `npm run results:release-existing` does the same.

---

## When something is wrong

| What you see | Where to look |
|---|---|
| Caddy never gets a certificate | `dig +short tacet.co.in`; ports 80 and 443 open; `docker compose logs caddy` |
| The app restarts in a loop | `docker compose logs app` — almost always a missing required variable, named in the error |
| The ranking service exits at once | `NVIDIA_API_KEY` is missing or blank; the error names the variable |
| Run or Submit says the code runner is unavailable | `docker compose logs app` for `[runner]` lines (they name the stage and the E2B error type, never the key); `unauthorised` means a wrong `E2B_API_KEY`, `misconfigured` a missing template (step 3); check E2B's status page |
| The editor keeps saying "busy, retrying" | Every shared slot is in use; see step 7 before raising the limits |
| "Ranking in progress" never finishes | `docker compose logs ranking-service` for 429s; lower `NIM_RATE_LIMIT_PER_MINUTE`; more sandboxes is not the fix here — the limit is NVIDIA's |
| Disk filling | `docker system prune -f` and check `BACKUP_KEEP_DAYS` |

Logs for one service, following:

```bash
docker compose logs -f --tail=100 <service>
```

## What this deployment does not do

- **One host, no redundancy.** A reboot is an outage. That is an accepted trade for the pilot.
- **No log shipping and no metrics.** `docker compose logs` is the whole story.
- **One ranking-service worker**, because the NIM rate limiter in `nim_transport.py` is per process and a second worker would quietly double the limit.
- **No automatic restore test.** Step 9 asks you to do it once by hand, and that is the step people skip.
