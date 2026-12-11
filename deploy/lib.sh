# shellcheck shell=bash
# Shared by deploy.sh (build on the VPS) and ci-deploy.sh (images built by GitHub Actions), ADR 0013.
# Sourced, not run. The compose file is always the one installed in /opt/defigents/app.
APP_DIR=/opt/defigents/app
ENV_FILE=/opt/defigents/.env

compose() { docker compose -p defigents -f "$APP_DIR/compose.prod.yaml" --env-file "$ENV_FILE" "$@"; }

require_env_file() {
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Missing $ENV_FILE: copy it from the PC (deploy/.env.production) first." >&2
    exit 1
  fi
  chmod 600 "$ENV_FILE"
}

# Secrets added after the first deploy: generated once on the VPS, never printed, never overwritten.
ensure_generated_secret() {
  local name=$1 bytes=$2
  if ! grep -q "^${name}=." "$ENV_FILE"; then
    sed -i "/^${name}=\$/d" "$ENV_FILE"
    [[ -z $(tail -c1 "$ENV_FILE") ]] || echo >>"$ENV_FILE"
    printf '%s=%s\n' "$name" "$(openssl rand -hex "$bytes")" >>"$ENV_FILE"
    echo "Generated $name in $ENV_FILE."
  fi
}

# Expects the images defigents/node-app:latest, defigents/web:latest and defigents/signer:latest.
migrate_and_start() {
  # The signer's database role and the token the API presents to it (ADR 0039).
  ensure_generated_secret SIGNER_DB_PASSWORD 24
  ensure_generated_secret SIGNER_API_TOKEN 32

  echo "== Database and Valkey"
  compose up -d --wait postgres valkey

  echo "== Migrations and application role"
  compose run --rm tools node packages/db/src/cli/migrate.ts
  compose run --rm tools node packages/db/src/cli/setup-app-role.ts

  echo "== Signer, API, worker and web"
  # Compose recreates the signer only when its image or settings changed: a restart locks it.
  compose up -d --wait signer api worker web

  docker image prune -f >/dev/null
  compose ps
}
