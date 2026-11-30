#!/usr/bin/env bash
# Nightly encrypted database backup on the VPS (ADR 0013), run by cron as root:
#   15 3 * * * bash /opt/defigents/app/deploy/backup/backup.sh >> /var/log/defigents-backup.log 2>&1
#
# Two files per run, both encrypted with age to the PC's public key (the server cannot read them back):
# - roles: the database roles (restored first: policies and grants refer to them);
# - db: the database in pg_dump custom format.
# The PC pulls them with pull-backups.ps1; here they are kept 14 days.
set -euo pipefail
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
# Readable by the backup account the PC connects with, nobody else.
chgrp defibackup "$DIR" "$DIR"/defigents-*.age
chmod 750 "$DIR"
chmod 640 "$DIR"/defigents-*.age
find "$DIR" -name 'defigents-*.age' -mtime +"$KEEP_DAYS" -delete
echo "$(date -u +%FT%TZ) backup ok: $STAMP"
