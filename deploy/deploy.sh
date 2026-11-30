#!/usr/bin/env bash
# Manual fallback (ADR 0013): builds the images on the VPS and (re)starts DeFiGents. Run as root:
#   bash /opt/defigents/app/deploy/deploy.sh
# The usual path is the GitHub Actions deploy (ci-deploy.sh), which builds off the VPS.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_env_file

echo "== Building the images (a few minutes of CPU)"
compose --profile tools build

migrate_and_start
echo "Deploy done."
