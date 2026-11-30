#!/usr/bin/env bash
# Prints the one-time first-access link for https://defigents.example.com (valid 30 minutes). Run as root:
#   bash /opt/defigents/app/deploy/setup-link.sh
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose -p defigents -f compose.prod.yaml --env-file /opt/defigents/.env \
  run --rm tools node apps/api/src/cli/bootstrap-link.ts
