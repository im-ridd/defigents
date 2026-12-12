#!/usr/bin/env bash
# Prints the one-time first-access link for the site in WEB_ORIGIN (valid 30 minutes). Run as root:
#   bash /opt/defigents/app/deploy/setup-link.sh
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_env_file
compose run --rm tools node apps/api/src/cli/bootstrap-link.ts
