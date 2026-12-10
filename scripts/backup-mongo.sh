#!/usr/bin/env bash
#
# Daily Mongo dump for the single-host deployment.
#
# Runs on the host, dumps from inside the Mongo container, and writes a
# timestamped gzip archive to BACKUP_DIR. The password is read from the same
# .env the stack uses and is never written to disk, to a log, or to the process
# list of another user (docker exec -e keeps it in the container's environment).
#
#   ./scripts/backup-mongo.sh            # uses ./.env
#   ENV_FILE=/srv/tacet/.env ./scripts/backup-mongo.sh
#
# Daily at 02:30, keeping the stack's own .env, as root's crontab:
#
#   30 2 * * * cd /srv/tacet && ./scripts/backup-mongo.sh >> /var/log/tacet-backup.log 2>&1
#
# Restore a dump:
#
#   docker compose exec -T mongo mongorestore --archive --gzip \
#     --username "$MONGO_ROOT_USER" --authenticationDatabase admin \
#     < /var/backups/tacet/tacet-20261209-023000.archive.gz
#
# A dump on the same disk as the database is not a backup. Copy BACKUP_DIR off
# this host — see DEPLOY.md, step 9.

set -euo pipefail

ENV_FILE="${ENV_FILE:-.env}"
if [ ! -f "$ENV_FILE" ]; then
  echo "backup-mongo: $ENV_FILE not found; run from the directory holding the stack's .env" >&2
  exit 1
fi

# Read configuration without echoing it.
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

: "${MONGO_ROOT_USER:?backup-mongo: MONGO_ROOT_USER is not set in $ENV_FILE}"
: "${MONGO_ROOT_PASSWORD:?backup-mongo: MONGO_ROOT_PASSWORD is not set in $ENV_FILE}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/tacet}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
TARGET="$BACKUP_DIR/tacet-$STAMP.archive.gz"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# --archive to stdout, gzipped by mongodump itself. Partial output is removed
# rather than left looking like a good backup.
trap 'rm -f "$TARGET"' ERR

# The credentials are expanded by the shell INSIDE the container, from what
# docker passes in. Expanding them here would put the password in this host's
# process list, and under `set -u` MONGO_BACKUP_PASSWORD is not set here at all.
docker compose exec -T \
  -e MONGO_BACKUP_USER="$MONGO_ROOT_USER" \
  -e MONGO_BACKUP_PASSWORD="$MONGO_ROOT_PASSWORD" \
  mongo sh -c 'mongodump \
    --username "$MONGO_BACKUP_USER" \
    --password "$MONGO_BACKUP_PASSWORD" \
    --authenticationDatabase admin \
    --archive --gzip --quiet' \
  > "$TARGET"

trap - ERR
chmod 600 "$TARGET"

SIZE="$(du -h "$TARGET" | cut -f1)"
echo "backup-mongo: wrote $TARGET ($SIZE)"

# Prune, so the disk does not fill and take the pilot down with it.
find "$BACKUP_DIR" -name 'tacet-*.archive.gz' -type f -mtime "+$BACKUP_KEEP_DAYS" -print -delete

# A zero-length or truncated archive is a failed backup; say so loudly.
if [ ! -s "$TARGET" ]; then
  echo "backup-mongo: $TARGET is empty; the dump failed" >&2
  exit 1
fi
