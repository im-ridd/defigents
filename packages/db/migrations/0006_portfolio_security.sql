-- Portfolio security layer (ADR 0004, ADR 0008). Runs as the owner role.
--  * new tenant tables (wallet_chains, balance_snapshot_runs): forced RLS;
--  * prices: GLOBAL hypertable, read-only for the app role (no tenant data, no guarded view needed);
--  * assets and prices are written only through narrow SECURITY DEFINER functions owned by
--    `defigents_refdata`, so the app role still cannot write global tables directly;
--  * the worker lists the wallets of every tenant through `app.wallet_refs()`, owned by
--    `defigents_scheduler`, which returns ids only (no address, no label).

-- ---------------------------------------------------------------------------
-- Chains of the EVM catalog (packages/evm) not seeded yet. Mantle is missing on purpose (no SLIP-44).
-- ---------------------------------------------------------------------------
INSERT INTO chains (id, name, family) VALUES
  ('eip155:43114', 'Avalanche C-Chain', 'evm'),
  ('eip155:59144', 'Linea', 'evm'),
  ('eip155:534352', 'Scroll', 'evm'),
  ('eip155:324', 'zkSync Era', 'evm'),
  ('eip155:146', 'Sonic', 'evm'),
  ('eip155:80094', 'Berachain', 'evm'),
  ('eip155:999', 'HyperEVM', 'evm'),
  ('eip155:130', 'Unichain', 'evm'),
  ('eip155:81457', 'Blast', 'evm'),
  ('eip155:100', 'Gnosis', 'evm')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Tenant tables.
-- ---------------------------------------------------------------------------
ALTER TABLE wallet_chains ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallet_chains FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE balance_snapshot_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE balance_snapshot_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY wallet_chains_tenant ON wallet_chains FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
CREATE POLICY balance_snapshot_runs_tenant ON balance_snapshot_runs FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON wallet_chains TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON balance_snapshot_runs TO defigents_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Prices: global hypertable, monthly chunks, compressed per asset.
-- ---------------------------------------------------------------------------
SELECT create_hypertable('prices', by_range('ts', INTERVAL '30 days'));
--> statement-breakpoint
ALTER TABLE prices SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'asset_id',
  timescaledb.compress_orderby = 'ts DESC'
);
--> statement-breakpoint
GRANT SELECT ON assets, prices TO defigents_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Writer and scheduler roles: they own the definer functions below. NOLOGIN, no RLS bypass,
-- and the app role is not a member of them.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_refdata') THEN
    CREATE ROLE defigents_refdata NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_scheduler') THEN
    CREATE ROLE defigents_scheduler NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
-- Lets a non-superuser owner transfer function ownership to these roles.
GRANT defigents_refdata, defigents_scheduler TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_refdata, defigents_scheduler;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON assets TO defigents_refdata;
--> statement-breakpoint
GRANT SELECT, INSERT ON prices TO defigents_refdata;
--> statement-breakpoint
GRANT SELECT ON chains TO defigents_refdata;
--> statement-breakpoint

-- Merges asset metadata: a NULL never erases a known value; decimals never change once known.
-- Input: [{ id, chain_id, symbol, name, decimals, logo_url, spam, source }]. Returns rows written.
CREATE FUNCTION app.upsert_assets(p_assets jsonb) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH input AS (
      SELECT DISTINCT ON (x.id) x.*
        FROM jsonb_to_recordset(p_assets) AS x(id text, chain_id text, symbol text, name text,
                                                decimals integer, logo_url text, spam boolean, source text)
       WHERE x.id IS NOT NULL AND x.chain_id IS NOT NULL AND x.source IS NOT NULL
         AND starts_with(x.id, x.chain_id || '/')
         AND (x.decimals IS NULL OR x.decimals BETWEEN 0 AND 255)
       ORDER BY x.id
    ), written AS (
      INSERT INTO public.assets AS a (id, chain_id, symbol, name, decimals, logo_url, spam, source, updated_at)
      SELECT id, chain_id, left(symbol, 64), left(name, 200), decimals, left(logo_url, 1000), spam,
             left(source, 64), now()
        FROM input
      ON CONFLICT (id) DO UPDATE SET
        symbol = coalesce(EXCLUDED.symbol, a.symbol),
        name = coalesce(EXCLUDED.name, a.name),
        decimals = coalesce(a.decimals, EXCLUDED.decimals),
        logo_url = coalesce(EXCLUDED.logo_url, a.logo_url),
        spam = coalesce(EXCLUDED.spam, a.spam),
        source = EXCLUDED.source,
        updated_at = now()
      RETURNING 1
    )
    SELECT count(*)::integer FROM written
  $$;
--> statement-breakpoint

-- Appends prices; an existing (asset, ts) is kept. Input: [{ asset_id, ts, usd, source }].
CREATE FUNCTION app.record_prices(p_prices jsonb) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH written AS (
      INSERT INTO public.prices (asset_id, ts, usd, source)
      SELECT x.asset_id, x.ts, x.usd, left(x.source, 64)
        FROM jsonb_to_recordset(p_prices) AS x(asset_id text, ts timestamptz, usd numeric, source text)
       WHERE x.asset_id IS NOT NULL AND x.ts IS NOT NULL AND x.usd >= 0 AND x.source IS NOT NULL
      ON CONFLICT DO NOTHING
      RETURNING 1
    )
    SELECT count(*)::integer FROM written
  $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Scheduler: sees only the ids of wallets, and only through this function.
-- ---------------------------------------------------------------------------
GRANT SELECT (id, tenant_id) ON wallets TO defigents_scheduler;
--> statement-breakpoint
CREATE POLICY wallets_scheduler ON wallets FOR SELECT TO defigents_scheduler USING (true);
--> statement-breakpoint
CREATE FUNCTION app.wallet_refs() RETURNS TABLE (tenant_id uuid, wallet_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT w.tenant_id, w.id FROM public.wallets w ORDER BY w.tenant_id, w.id $$;
--> statement-breakpoint

-- The new owners need CREATE on the schema to receive ownership; it is taken back right after.
GRANT CREATE ON SCHEMA app TO defigents_refdata, defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.upsert_assets(jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.record_prices(jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.wallet_refs() OWNER TO defigents_scheduler;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata, defigents_scheduler;
--> statement-breakpoint
-- Functions are executable by PUBLIC by default: restrict them to the app role.
REVOKE EXECUTE ON FUNCTION app.upsert_assets(jsonb), app.record_prices(jsonb), app.wallet_refs() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.upsert_assets(jsonb), app.record_prices(jsonb), app.wallet_refs() TO defigents_app;
