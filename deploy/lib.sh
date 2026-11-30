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

# Expects the images defigents/node-app:latest and defigents/web:latest to be present.
migrate_and_start() {
  echo "== Database and Valkey"
  compose up -d --wait postgres valkey

  echo "== Migrations and application role"
  compose run --rm tools node packages/db/src/cli/migrate.ts
  compose run --rm tools node packages/db/src/cli/setup-app-role.ts

  echo "== API, worker and web"
  compose up -d --wait api worker web

  docker image prune -f >/dev/null
  compose ps
}
