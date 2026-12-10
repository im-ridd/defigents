#!/usr/bin/env bash
# Loads a curated airdrop card (A8, ADR 0038) from a JSON file: creates it as written (usually a
# draft) or replaces the card with the same name. Run as root on the VPS:
#   bash /opt/defigents/app/deploy/airdrop-card.sh <platform user id> < card.json
set -euo pipefail
source "$(dirname "$0")/lib.sh"
compose exec -T api node apps/api/src/cli/airdrop-card.ts --as "$1"
