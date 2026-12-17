#!/usr/bin/env bash
# Nightly encrypted database backup on the VPS (ADR 0013), run by cron as root:
#   15 3 * * * bash /opt/defigents/app/deploy/backup/backup.sh >> /var/log/defigents-backup.log 2>&1
#
# Two files per run, both encrypted with age to the operator's public key (the server cannot read
# them back):
# - roles: the database roles (restored first: policies and grants refer to them);
# - db: the database in pg_dump custom format.
# Kept 14 days. The operator downloads them from the admin page (the API mounts this folder
# read-only); the PC can also pull them with pull-backups.ps1. The deploy installs the cron line
# once /opt/defigents/backup-recipient.txt exists (deploy/lib.sh).
set -euo pipefail
# cron runs with PATH=/usr/bin:/bin; age may be the release binary in /usr/local/bin (post-quantum keys
# need age 1.3 or later, newer than the distribution package).
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/var/backups/defigents
RECIPIENTS=/opt/defigents/backup-recipient.txt
KEEP_DAYS=14
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

compose() {
  docker compose -p defigents -f /opt/defigents/app/compose.prod.yaml --env-file /opt/defigents/.env "$@"
}

mkdir -p "$DIR"
trap 'rm -f "$DIR"/*.partial' EXIT

compose exec -T postgres pg_dumpall -U defigents_owner --roles-only |
  age -R "$RECIPIENTS" >"$DIR/defigents-$STAMP-roles.sql.age.partial"
compose exec -T postgres pg_dump -U defigents_owner -d defigents --format=custom |
  age -R "$RECIPIENTS" >"$DIR/defigents-$STAMP-db.dump.age.partial"

for file in "$DIR"/*.partial; do mv "$file" "${file%.partial}"; done
# Readable by the API's container (another user) and by the PC's read-only account: the files are
# encrypted, so being readable gives away nothing.
chmod 755 "$DIR"
chmod 644 "$DIR"/defigents-*.age
find "$DIR" -name 'defigents-*.age' -mtime +"$KEEP_DAYS" -delete
echo "$(date -u +%FT%TZ) backup ok: $STAMP"
