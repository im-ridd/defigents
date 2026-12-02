-- protocols is global reference data (ADR 0008, ADR 0020): the app role only reads it; the worker
-- replaces a provider's whole reading through app.replace_protocols, owned by defigents_refdata.
GRANT SELECT ON protocols TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON protocols TO defigents_refdata;
--> statement-breakpoint
-- Input: [{ slug, name, category, tvl_usd, tvl_change_7d, listed_at, audits, url, last_hack_at,
-- last_hack_lost_usd }]. Replaces every protocol of p_source; returns the protocols written.
CREATE FUNCTION app.replace_protocols(p_source text, p_protocols jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    DELETE FROM public.protocols WHERE source = left(p_source, 64);
    INSERT INTO public.protocols AS p (slug, name, category, tvl_usd, tvl_change_7d, listed_at, audits, url,
                                      last_hack_at, last_hack_lost_usd, source, updated_at)
    SELECT DISTINCT ON (x.slug) left(x.slug, 100), left(x.name, 200), left(x.category, 100), x.tvl_usd,
           x.tvl_change_7d, x.listed_at, x.audits, left(x.url, 500), x.last_hack_at, x.last_hack_lost_usd,
           left(p_source, 64), now()
      FROM jsonb_to_recordset(p_protocols) AS x(slug text, name text, category text, tvl_usd numeric,
                                                tvl_change_7d numeric, listed_at timestamptz, audits integer,
                                                url text, last_hack_at timestamptz, last_hack_lost_usd numeric)
     WHERE x.slug IS NOT NULL AND x.name IS NOT NULL
     ORDER BY x.slug
    -- A protocol another source also lists: the latest reading wins.
    ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category,
      tvl_usd = EXCLUDED.tvl_usd, tvl_change_7d = EXCLUDED.tvl_change_7d, listed_at = EXCLUDED.listed_at,
      audits = EXCLUDED.audits, url = EXCLUDED.url, last_hack_at = EXCLUDED.last_hack_at,
      last_hack_lost_usd = EXCLUDED.last_hack_lost_usd, source = EXCLUDED.source, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.replace_protocols(text, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.replace_protocols(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.replace_protocols(text, jsonb) TO defigents_app;
--> statement-breakpoint
-- Pools also carry the provider's note (ADR 0020). CREATE OR REPLACE keeps owner and grants.
CREATE OR REPLACE FUNCTION app.replace_yield_pools(p_source text, p_pools jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    DELETE FROM public.yield_pools WHERE source = left(p_source, 64);
    INSERT INTO public.yield_pools AS y (pool_id, chain_id, project, symbol, underlying, underlying_symbols,
                                        underlying_prices, tvl_usd, apy, apy_base, apy_reward, stablecoin, il_risk,
                                        pool_meta, source, updated_at)
    SELECT DISTINCT ON (x.pool_id) left(x.pool_id, 100), left(x.chain_id, 100), left(x.project, 100),
           left(x.symbol, 200), coalesce(x.underlying, '{}'), coalesce(x.underlying_symbols, '{}'),
           coalesce(x.underlying_prices, '{}'), x.tvl_usd, x.apy, x.apy_base, x.apy_reward,
           coalesce(x.stablecoin, false), coalesce(x.il_risk, false), left(x.pool_meta, 200), left(p_source, 64), now()
      FROM jsonb_to_recordset(p_pools) AS x(pool_id text, chain_id text, project text, symbol text,
                                            underlying text[], underlying_symbols text[], underlying_prices numeric[],
                                            tvl_usd numeric, apy numeric, apy_base numeric, apy_reward numeric,
                                            stablecoin boolean, il_risk boolean, pool_meta text)
     WHERE x.pool_id IS NOT NULL AND x.chain_id IS NOT NULL AND x.project IS NOT NULL AND x.symbol IS NOT NULL
       AND x.tvl_usd >= 0
     ORDER BY x.pool_id
    -- A pool another source also lists: the latest reading wins.
    ON CONFLICT (pool_id) DO UPDATE SET chain_id = EXCLUDED.chain_id, project = EXCLUDED.project,
      symbol = EXCLUDED.symbol, underlying = EXCLUDED.underlying, underlying_symbols = EXCLUDED.underlying_symbols,
      underlying_prices = EXCLUDED.underlying_prices, tvl_usd = EXCLUDED.tvl_usd, apy = EXCLUDED.apy,
      apy_base = EXCLUDED.apy_base, apy_reward = EXCLUDED.apy_reward, stablecoin = EXCLUDED.stablecoin,
      il_risk = EXCLUDED.il_risk, pool_meta = EXCLUDED.pool_meta, source = EXCLUDED.source, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- Protocol preferences (ADR 0020): tenant table with forced RLS, like positions (0027).
ALTER TABLE protocol_preferences ADD CONSTRAINT protocol_preferences_choice CHECK (choice IN ('trusted', 'hidden'));
--> statement-breakpoint
ALTER TABLE protocol_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE protocol_preferences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY protocol_preferences_tenant ON protocol_preferences FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON protocol_preferences TO defigents_app;
