#!/usr/bin/env bash
# Proves that a backup can be restored (ADR 0013). Runs on the PC (Git Bash) or any machine with
# Docker: restores into a throwaway TimescaleDB container and prints row counts, then removes it.
#
#   bash deploy/backup/restore-test.sh <roles file> <db file> [age identity file]
#
# Files ending in .age are decrypted with the identity (the private key that stays on the PC).
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "uso: restore-test.sh <...-roles.sql[.age]> <...-db.dump[.age]> [chiave age]" >&2
  exit 2
fi
ROLES=$1
DUMP=$2
IDENTITY=${3:-}
CONTAINER=defigents-restore-test
IMAGE=timescale/timescaledb:2.32.1-pg17

plain() {
  if [[ $1 == *.age ]]; then
    [[ -n $IDENTITY ]] || { echo "serve la chiave age per $1" >&2; exit 2; }
    age -d -i "$IDENTITY" "$1"
  else
    cat "$1"
  fi
}

sql() { docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -q -U defigents_owner "$@"; }

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
trap 'docker rm -f "$CONTAINER" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$CONTAINER" -e POSTGRES_USER=defigents_owner -e POSTGRES_PASSWORD=restore-test \
  -e POSTGRES_DB=postgres "$IMAGE" >/dev/null
# The image first runs a temporary server for its set-up, then restarts: wait for the real one.
until docker logs "$CONTAINER" 2>&1 | grep -q 'PostgreSQL init process complete'; do sleep 1; done
until docker exec "$CONTAINER" pg_isready -U defigents_owner -d postgres >/dev/null 2>&1; do sleep 1; done

echo "== Ruoli"
# The owner role already exists in the new cluster: that one error is expected.
plain "$ROLES" | docker exec -i "$CONTAINER" psql -q -U defigents_owner -d postgres 2>&1 | grep -v 'already exists' || true

echo "== Database"
sql -d postgres -c 'CREATE DATABASE defigents'
sql -d defigents -c 'CREATE EXTENSION IF NOT EXISTS timescaledb' -c 'SELECT timescaledb_pre_restore()' >/dev/null
# pg_restore reports the already created extension as an error: the counts below are the real check.
plain "$DUMP" | docker exec -i "$CONTAINER" pg_restore -U defigents_owner -d defigents 2>&1 |
  grep -v 'already exists' || true
sql -d defigents -c 'SELECT timescaledb_post_restore()' >/dev/null

echo "== Righe ripristinate"
sql -d defigents -c "
  SELECT 'users' AS tabella, count(*) FROM users
  UNION ALL SELECT 'wallets', count(*) FROM wallets
  UNION ALL SELECT 'balance_snapshots', count(*) FROM balance_snapshots
  UNION ALL SELECT 'prices', count(*) FROM prices
  UNION ALL SELECT 'audit_log', count(*) FROM audit_log"
echo "Ripristino riuscito."
