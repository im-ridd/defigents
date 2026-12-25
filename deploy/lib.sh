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
  # The public address lives only here, never in the repository.
  WEB_ORIGIN=$(sed -n 's/^WEB_ORIGIN=//p' "$ENV_FILE" | tail -n 1)
  if [[ ! $WEB_ORIGIN =~ ^https://[a-z0-9.-]+$ ]]; then
    echo "Missing WEB_ORIGIN=https://<domain> in $ENV_FILE (docs/deploy.md)." >&2
    exit 1
  fi
}

# The public site through nginx and certbot, as a browser reaches it. Never prints the address.
check_public_site() {
  if curl -fsS -o /dev/null --max-time 15 "$WEB_ORIGIN/api/health"; then
    echo "== Public site answers."
  else
    echo "::warning::The public site does not answer /api/health (nginx and certbot set up?)"
  fi
}

# Whether the settings file has a value for a name.
has_setting() { grep -q "^$1=." "$ENV_FILE"; }

# Writes a setting that has no value yet. Never prints it.
write_setting() {
  sed -i "/^$1=\$/d" "$ENV_FILE"
  [[ -z $(tail -c1 "$ENV_FILE") ]] || echo >>"$ENV_FILE"
  printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
}

# Secrets added after the first deploy: generated once on the VPS, never printed, never overwritten.
ensure_generated_secret() {
  local name=$1 bytes=$2
  if ! has_setting "$name"; then
    write_setting "$name" "$(openssl rand -hex "$bytes")"
    echo "Generated $name in $ENV_FILE."
  fi
}

# Where the trading keys made for Pacifica may work from (ADR 0050): this server's public address, the
# one its containers leave through. Never printed; an address written by hand is never overwritten.
PRIVATE_IPV4='^(10|127|169\.254|192\.168|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\.'
ensure_trading_key_address() {
  if has_setting SIGNER_TRADING_KEY_IPS; then return; fi
  local address
  address=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1 || true)
  if [[ -z $address || $address =~ $PRIVATE_IPV4 ]]; then
    echo "::warning::This server's public address was not found: set SIGNER_TRADING_KEY_IPS in $ENV_FILE, or trading on Pacifica cannot be enabled"
    return
  fi
  write_setting SIGNER_TRADING_KEY_IPS "$address"
  echo "Set SIGNER_TRADING_KEY_IPS in $ENV_FILE."
}

# The nightly database backup (ADR 0013): the folder the API mounts, and the cron line once the
# operator's age public key is on the server. Never overwrites a line that is already right.
BACKUP_DIR=/var/backups/defigents
BACKUP_RECIPIENT=/opt/defigents/backup-recipient.txt
BACKUP_CRON=/etc/cron.d/defigents-backup
ensure_backup_schedule() {
  install -d -m 755 "$BACKUP_DIR"
  if [[ ! -s $BACKUP_RECIPIENT ]] || ! command -v age >/dev/null; then
    echo "::warning::Database backups are not set up: age and $BACKUP_RECIPIENT are needed (docs/deploy.md, section 3)"
    return
  fi
  local line="15 3 * * * root bash $APP_DIR/deploy/backup/backup.sh >> /var/log/defigents-backup.log 2>&1"
  if [[ ! -f $BACKUP_CRON || $(cat "$BACKUP_CRON") != "$line" ]]; then
    printf '%s\n' "$line" >"$BACKUP_CRON"
    chmod 644 "$BACKUP_CRON"
    echo "== Nightly database backup scheduled at 03:15"
  fi
}

# Expects the images defigents/node-app:latest, defigents/web:latest and defigents/signer:latest.
migrate_and_start() {
  # The signer's database role and the token the API presents to it (ADR 0039).
  ensure_generated_secret SIGNER_DB_PASSWORD 24
  ensure_generated_secret SIGNER_API_TOKEN 32
  # The engine's own token at the signer (ADR 0042), different from the API's.
  ensure_generated_secret SIGNER_ENGINE_TOKEN 32
  ensure_trading_key_address

  ensure_backup_schedule

  echo "== Database and Valkey"
  compose up -d --wait postgres valkey

  echo "== Migrations and application role"
  compose run --rm tools node packages/db/src/cli/migrate.ts
  compose run --rm tools node packages/db/src/cli/setup-app-role.ts

  echo "== Signer, API, worker, engine and web"
  # Compose recreates the signer only when its image or settings changed: a restart locks it.
  compose up -d --wait signer api worker engine web

  docker image prune -f >/dev/null
  compose ps
}
