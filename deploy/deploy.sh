#!/usr/bin/env bash
# Builds and (re)starts DeFiGents on the VPS (ADR 0013). Run as root from /opt/defigents/app:
#   bash deploy/deploy.sh
# Idempotent: the first deploy and every update use the same steps.
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=/opt/defigents/.env

compose() { docker compose -p defigents -f compose.prod.yaml --env-file "$ENV_FILE" "$@"; }

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Manca $ENV_FILE: copialo dal PC (deploy/.env.production) prima del deploy." >&2
  exit 1
fi
chmod 600 "$ENV_FILE"

echo "== Build delle immagini"
compose --profile tools build

echo "== Database e Valkey"
compose up -d --wait postgres valkey

echo "== Migrazioni e ruolo applicativo"
compose run --rm tools node packages/db/src/cli/migrate.ts
compose run --rm tools node packages/db/src/cli/setup-app-role.ts

echo "== API, worker e web"
compose up -d --wait api worker web

docker image prune -f >/dev/null
compose ps
echo "Deploy completato."
