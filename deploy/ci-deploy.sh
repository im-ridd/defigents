#!/usr/bin/env bash
# Forced command of the GitHub Actions deploy key (ADR 0013), in root's authorized_keys as:
#   restrict,command="bash /opt/defigents/app/deploy/ci-deploy.sh" ssh-ed25519 AAAA... defigents-deploy
#
# The key can only ask for "deploy <commit>". The registry credentials arrive on stdin (user, then
# token: the job's short-lived GITHUB_TOKEN) and live in a temporary Docker config, never on disk.
# Image names come from /opt/defigents/ci.conf (IMAGE_REPO=ghcr.io/<owner>/<repo>), never from the request.
# The compose file and these scripts are the copies installed here by hand: CI ships application
# code, it cannot change how containers run on this host. If the commit changes them, the deploy
# stops and asks for a manual update of /opt/defigents/app.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_env_file

CONF=/opt/defigents/ci.conf

request=${SSH_ORIGINAL_COMMAND:-}
if [[ ! $request =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  echo "Refused: expected 'deploy <full commit SHA>'." >&2
  exit 2
fi
commit=${BASH_REMATCH[1]}

image_repo=$(sed -n 's/^IMAGE_REPO=//p' "$CONF" 2>/dev/null || true)
if [[ ! $image_repo =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+$ ]]; then
  echo "Missing or invalid IMAGE_REPO in $CONF." >&2
  exit 1
fi
node_image="$image_repo/node-app:$commit"
web_image="$image_repo/web:$commit"

echo "== Pulling the images of $commit"
if ! IFS= read -r registry_user || ! IFS= read -r registry_token; then
  echo "Missing registry credentials on stdin." >&2
  exit 2
fi
docker_config=$(mktemp -d)
trap 'rm -rf "$docker_config"' EXIT
printf '%s' "$registry_token" |
  DOCKER_CONFIG=$docker_config docker login ghcr.io -u "$registry_user" --password-stdin >/dev/null
DOCKER_CONFIG=$docker_config docker pull -q "$node_image"
DOCKER_CONFIG=$docker_config docker pull -q "$web_image"
rm -rf "$docker_config"

echo "== Checking compose file and scripts against the installed copies"
manifest='sha256sum --tag compose.prod.yaml deploy/*.sh deploy/backup/*.sh'
installed=$(cd "$APP_DIR" && sh -c "$manifest")
shipped=$(docker run --rm --network none -w /app --entrypoint sh "$node_image" -c "$manifest")
if [[ $installed != "$shipped" ]]; then
  echo "Stopped: this commit changes compose.prod.yaml or the deploy scripts:" >&2
  diff <(echo "$installed") <(echo "$shipped") | sed -n 's/^> SHA256 (\(.*\)) = .*/\1/p' >&2 || true
  echo "Update /opt/defigents/app by hand (docs/deploy.md, section 2), then re-run the deploy." >&2
  docker rmi "$node_image" "$web_image" >/dev/null
  exit 3
fi

# Same local names as a build on the VPS: compose, setup-link and backups keep working unchanged.
docker tag "$node_image" defigents/node-app:latest
docker tag "$web_image" defigents/web:latest
docker rmi "$node_image" "$web_image" >/dev/null

migrate_and_start
echo "$commit" >/opt/defigents/deployed-commit
echo "Deployed $commit."
