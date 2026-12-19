# Deploying TACET on one Ubuntu VM

One host runs everything: the Next.js app, the FastAPI ranking service, Mongo, Neo4j, Judge0 with its own Postgres and Redis, and Caddy for HTTPS on `tacet.co.in`.

Written for a fresh **Ubuntu 24.04 LTS** VM with 4 vCPU, 8 GB RAM and 40 GB disk. That is enough for one department: the limit in practice is Judge0's worker count and NVIDIA NIM's rate limit, not the box.

Read this through before starting. Steps 1 to 4 prepare the host, 5 to 7 bring the stack up, 8 to 10 are what makes it survivable.

---

## What talks to what

```
internet ──443──▶ caddy ──▶ app ──▶ ranking-service ──▶ api.nvidia.com
                             │
                             ├──▶ mongo        (named volume)
                             ├──▶ neo4j        (named volume)
                             └──▶ judge0 ──▶ judge0-workers ──▶ db, redis
                                               (no network out at all)
```

Three compose networks:

| Network | Who is on it | Egress |
|---|---|---|
| `edge` | `caddy`, `app` | yes |
| `backend` | `app`, `ranking-service`, `mongo`, `neo4j`, `judge0` | yes — NIM and email need it |
| `sandbox` | `judge0`, `judge0-workers`, `db`, `redis` | **no** (`internal: true`) |

**Caddy is the only service that publishes a port.** Judge0 runs code students write, so it is reachable only from inside `backend`, and the workers that actually execute that code sit on `sandbox`, which has no route out. `scripts/deployment.test.mjs` fails if anyone adds a `ports:` line to Judge0, Mongo, Neo4j, Postgres or Redis.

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

## 3. The two kernel flags Judge0 needs

Judge0's `isolate` sandbox needs cgroup v1 memory and swap accounting. Without them submissions fail with a cgroup error that looks like a Judge0 bug.

```bash
sudo sed -i 's/^GRUB_CMDLINE_LINUX_DEFAULT="\(.*\)"$/GRUB_CMDLINE_LINUX_DEFAULT="\1 systemd.unified_cgroup_hierarchy=0 systemd.legacy_systemd_cgroup_controller cgroup_enable=memory swapaccount=1"/' /etc/default/grub
sudo update-grub
sudo reboot
```

After the reboot, confirm:

```bash
cat /proc/cmdline | tr ' ' '\n' | grep -E 'cgroup|swapaccount'
stat -fc %T /sys/fs/cgroup   # expect: tmpfs  (cgroup v1), not cgroup2fs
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
openssl rand -base64 36   # MONGO_ROOT_PASSWORD, NEO4J_PASSWORD, JUDGE0_POSTGRES_PASSWORD, JUDGE0_REDIS_PASSWORD (run it once per secret)
openssl rand -hex 32      # JUDGE0_AUTH_TOKEN
```

The values that are not secrets, and must be exactly these for the compose network to resolve:

```
TACET_DOMAIN=tacet.co.in
TACET_ACME_EMAIL=<an address you read>
APP_BASE_URL=https://tacet.co.in
MONGODB_URI=mongodb://<MONGO_ROOT_USER>:<MONGO_ROOT_PASSWORD>@mongo:27017/tacet?authSource=admin
NEO4J_URI=bolt://neo4j:7687
RANKING_SERVICE_URL=http://ranking-service:8001
JUDGE0_URL=http://judge0:2358
NODE_ENV=production
```

`NVIDIA_API_KEY` comes from your NVIDIA developer account, and `RESEND_API_KEY` plus a verified `EMAIL_FROM` from Resend. The app refuses to start in production without `MONGODB_URI`, `JWT_SECRET`, `APP_BASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `RANKING_SERVICE_SECRET` and the three Neo4j variables; the ranking service refuses to start without `NVIDIA_API_KEY`. There are no fallbacks on purpose.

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
docker compose exec app node -e "fetch('http://judge0:2358/about',{headers:{'X-Auth-Token':process.env.JUDGE0_AUTH_TOKEN}}).then(r=>console.log(r.status))"
curl -sS -o /dev/null -w '%{http_code}\n' http://<the VM's public IP>:2358/about   # expect a connection failure, NOT 200
```

That last one is the important check: Judge0 must not answer from outside.

## 7. Judge0's languages

Judge0 1.13.1 ships its own language images. Confirm the four the pilot uses are present:

```bash
docker compose exec app node -e "fetch('http://judge0:2358/languages',{headers:{'X-Auth-Token':process.env.JUDGE0_AUTH_TOKEN}}).then(r=>r.json()).then(l=>console.log(l.filter(x=>/python|java|c\+\+|rust/i.test(x.name)).map(x=>x.id+' '+x.name).join('\n')))"
```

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
| Submissions time out | `docker compose logs judge0-workers`; the cgroup flags in step 3 |
| "Ranking in progress" never finishes | `docker compose logs ranking-service` for 429s; lower `NIM_RATE_LIMIT_PER_MINUTE` or raise `JUDGE0_WORKERS` is not the fix here — the limit is NVIDIA's |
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
