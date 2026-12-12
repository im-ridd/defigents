#!/usr/bin/env bash
# Run on the VPS by the GitHub Actions deploy (ADR 0013), after it copied compose.prod.yaml and
# deploy/ of the commit to /opt/defigents/app:
#   printf '%s\n%s\n' <registry user> <registry token> | bash /opt/defigents/app/deploy/ci-deploy.sh <commit> <image repo>
# Pulls the images CI built for that commit and restarts the stack. The registry credentials arrive
# on stdin (the job's short-lived GITHUB_TOKEN) and live in a temporary Docker config, never on disk.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_env_file

commit=${1:-}
image_repo=${2:-}
if [[ ! $commit =~ ^[0-9a-f]{40}$ || ! $image_repo =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+$ ]]; then
  echo "Usage: ci-deploy.sh <full commit SHA> ghcr.io/<owner>/<repo>" >&2
  exit 2
fi
if ! IFS= read -r registry_user || ! IFS= read -r registry_token; then
  echo "Missing registry credentials on stdin." >&2
  exit 2
fi
node_image="$image_repo/node-app:$commit"
web_image="$image_repo/web:$commit"
signer_image="$image_repo/signer:$commit"

echo "== Pulling the images of $commit"
docker_config=$(mktemp -d)
trap 'rm -rf "$docker_config"' EXIT
printf '%s' "$registry_token" |
  DOCKER_CONFIG=$docker_config docker login ghcr.io -u "$registry_user" --password-stdin >/dev/null
DOCKER_CONFIG=$docker_config docker pull -q "$node_image"
DOCKER_CONFIG=$docker_config docker pull -q "$web_image"
DOCKER_CONFIG=$docker_config docker pull -q "$signer_image"
rm -rf "$docker_config"

# Same local names as a build on the VPS: compose, setup-link and backups work the same either way.
docker tag "$node_image" defigents/node-app:latest
docker tag "$web_image" defigents/web:latest

# The signer image is rebuilt at every commit, but its content changes only with the signer's own code
# and dependencies. Keep the running image when the content is the same, so compose does not restart
# the signer (a restart locks it until the operator unlocks it, ADR 0041).
content_of() { docker run --rm --entrypoint cat "$1" /signer-content.sha256 2>/dev/null || true; }
new_content=$(content_of "$signer_image")
old_content=$(docker image inspect defigents/signer:latest >/dev/null 2>&1 && content_of defigents/signer:latest || true)
if [[ -n $new_content && $new_content == "$old_content" ]]; then
  echo "== Signer unchanged ($new_content): kept running"
else
  echo "== Signer changed: it restarts locked, unlock it from the operator page"
  docker tag "$signer_image" defigents/signer:latest
fi
docker rmi "$node_image" "$web_image" "$signer_image" >/dev/null

migrate_and_start
echo "$commit" >/opt/defigents/deployed-commit
check_public_site
echo "Deployed $commit."
