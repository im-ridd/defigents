-- Security layer (ADR 0004): application role, tenant/user context, Row Level Security,
-- grants, the balance hypertable (guarded view) and the append-only audit log with a per-tenant hash chain.
-- Runs as the owner role (`defigents_owner`). Statement breakpoints are required by the Drizzle migrator.

CREATE EXTENSION IF NOT EXISTS timescaledb;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Application role: used by API and worker. Never superuser, never BYPASSRLS.
-- It is created without LOGIN; `db:setup-app-role` enables login with a password from the environment,
-- so no secret ever lives in a migration.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_app') THEN
    CREATE ROLE defigents_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Request context, set per transaction with set_config(..., true) by `withTenant` / `withUser`.
-- Empty or missing setting => NULL => no row matches any policy.
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_tenant() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Balance history as a hypertable. Verified on TimescaleDB 2.32 (2026-11-29):
--  * RLS on a hypertable is NOT inherited by its chunks (_timescaledb_internal._hyper_*), which
--    the app role could query directly; revoking the internal schema breaks every query instead;
--  * columnstore compression is refused on tables with RLS.
-- Therefore tenant hypertables use the "guarded view" pattern: no RLS and NO privileges for the
-- app role on the hypertable (chunks inherit the hypertable ACL, so they are unreachable too);
-- access only through a security_barrier view filtered on the tenant, WITH CHECK OPTION.
-- ---------------------------------------------------------------------------
SELECT create_hypertable('balance_snapshots', by_range('ts', INTERVAL '7 days'));
--> statement-breakpoint
ALTER TABLE balance_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'tenant_id, wallet_id, asset_id',
  timescaledb.compress_orderby = 'ts DESC'
);
--> statement-breakpoint
CREATE VIEW tenant_balance_snapshots WITH (security_barrier = true) AS
  SELECT tenant_id, wallet_id, asset_id, ts, raw, decimals, source
  FROM balance_snapshots
  WHERE tenant_id = app.current_tenant()
  WITH CASCADED CHECK OPTION;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Row Level Security. FORCE makes policies apply to the table owner too.
-- ---------------------------------------------------------------------------
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE users FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- memberships: visible inside the current tenant, or to the user they belong to (tenant picker after login).
CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (tenant_id = app.current_tenant() OR user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY memberships_write ON memberships FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint

-- tenants: the current tenant, plus the tenants the current user is a member of.
CREATE POLICY tenants_select ON tenants FOR SELECT
  USING (
    id = app.current_tenant()
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = tenants.id AND m.user_id = app.current_user_id())
  );
--> statement-breakpoint
CREATE POLICY tenants_insert ON tenants FOR INSERT WITH CHECK (id = app.current_tenant());
--> statement-breakpoint
CREATE POLICY tenants_update ON tenants FOR UPDATE
  USING (id = app.current_tenant())
  WITH CHECK (id = app.current_tenant());
--> statement-breakpoint

-- users: yourself, plus the members of the current tenant.
CREATE POLICY users_select ON users FOR SELECT
  USING (
    id = app.current_user_id()
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.tenant_id = app.current_tenant())
  );
--> statement-breakpoint
CREATE POLICY users_insert ON users FOR INSERT WITH CHECK (id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY users_update ON users FOR UPDATE
  USING (id = app.current_user_id())
  WITH CHECK (id = app.current_user_id());
--> statement-breakpoint

-- Plain tenant tables.
CREATE POLICY wallets_tenant ON wallets FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
CREATE POLICY audit_log_tenant ON audit_log FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Audit log: per-tenant hash chain + append-only.
-- Each row hashes the previous row's hash and its own content; `seq` is gapless per tenant,
-- so a deleted or edited row breaks verification. An advisory lock serialises writers per tenant.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.audit_hash(prev text, r audit_log) RETURNS text
  LANGUAGE sql STABLE
  AS $$
    SELECT encode(sha256(convert_to(concat_ws('|',
      coalesce(prev, ''),
      r.tenant_id::text,
      r.seq::text,
      coalesce(r.actor_user_id::text, ''),
      r.action,
      coalesce(r.target, ''),
      r.data::text,
      to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ), 'UTF8')), 'hex')
  $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.audit_chain() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  DECLARE
    last_seq bigint;
    last_hash text;
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('audit_log:' || NEW.tenant_id::text, 0));
    SELECT seq, hash INTO last_seq, last_hash
      FROM audit_log WHERE tenant_id = NEW.tenant_id ORDER BY seq DESC LIMIT 1;
    NEW.seq := coalesce(last_seq, 0) + 1;
    NEW.prev_hash := last_hash;
    NEW.created_at := now();
    NEW.hash := app.audit_hash(last_hash, NEW);
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION app.audit_chain();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.audit_reject_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION app.audit_reject_change();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.audit_reject_change();
--> statement-breakpoint

-- Returns the first `seq` whose chain does not verify, or NULL when the whole chain is intact.
-- Runs under the caller's RLS: it can only verify the current tenant.
CREATE OR REPLACE FUNCTION app.audit_verify(p_tenant uuid) RETURNS bigint
  LANGUAGE plpgsql STABLE
  AS $$
  DECLARE
    r audit_log;
    prev text := NULL;
    expected bigint := 1;
  BEGIN
    FOR r IN SELECT * FROM audit_log WHERE tenant_id = p_tenant ORDER BY seq LOOP
      IF r.seq <> expected OR r.prev_hash IS DISTINCT FROM prev OR r.hash <> app.audit_hash(prev, r) THEN
        RETURN r.seq;
      END IF;
      prev := r.hash;
      expected := expected + 1;
    END LOOP;
    RETURN NULL;
  END
  $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Grants: least privilege for the application role.
-- ---------------------------------------------------------------------------
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.current_tenant(), app.current_user_id(), app.audit_verify(uuid) TO defigents_app;
--> statement-breakpoint
GRANT SELECT ON chains TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tenants, users TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON memberships, wallets TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_log TO defigents_app;
--> statement-breakpoint
-- Hypertables: only the guarded view, never the table (see above).
GRANT SELECT, INSERT ON tenant_balance_snapshots TO defigents_app;
--> statement-breakpoint

-- Seed: chains already explored in the provider spikes (CAIP-2 ids).
INSERT INTO chains (id, name, family) VALUES
  ('eip155:1', 'Ethereum', 'evm'),
  ('eip155:42161', 'Arbitrum One', 'evm'),
  ('eip155:8453', 'Base', 'evm'),
  ('eip155:10', 'OP Mainnet', 'evm'),
  ('eip155:56', 'BNB Smart Chain', 'evm'),
  ('eip155:137', 'Polygon', 'evm'),
  ('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'Solana', 'solana')
ON CONFLICT (id) DO NOTHING;
