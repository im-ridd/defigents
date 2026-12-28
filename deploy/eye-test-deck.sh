#!/usr/bin/env bash
# Adds a deck of the Eye test (ADR 0061) from the file written by tools/eye-test. A deck already there stays
# as it is. Run as root on the VPS:
#   bash /opt/defigents/app/deploy/eye-test-deck.sh < bounces-1.json
set -euo pipefail
source "$(dirname "$0")/lib.sh"
compose exec -T api node apps/api/src/cli/eye-test-deck.ts
