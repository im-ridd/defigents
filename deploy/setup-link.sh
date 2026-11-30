#!/usr/bin/env bash
# Prints the one-time first-access link for https://defigents.example.com (valid 30 minutes). Run as root:
#   bash /opt/defigents/app/deploy/setup-link.sh
set -euo pipefail
source "$(dirname "$0")/lib.sh"
compose run --rm tools node apps/api/src/cli/bootstrap-link.ts
