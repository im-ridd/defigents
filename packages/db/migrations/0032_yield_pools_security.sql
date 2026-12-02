-- yield_pools is global reference data (ADR 0008): the app role only reads it; the worker replaces a
-- provider's whole reading through app.replace_yield_pools, owned by defigents_refdata.
GRANT SELECT ON yield_pools TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON yield_pools TO defigents_refdata;
--> statement-breakpoint
-- Input: [{ pool_id, chain_id, project, symbol, underlying, tvl_usd, apy, apy_base, apy_reward,
-- stablecoin, il_risk }]. Replaces every pool of p_source; returns the pools written.
CREATE FUNCTION app.replace_yield_pools(p_source text, p_pools jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    DELETE FROM public.yield_pools WHERE source = left(p_source, 64);
    INSERT INTO public.yield_pools AS y (pool_id, chain_id, project, symbol, underlying, tvl_usd, apy, apy_base,
                                        apy_reward, stablecoin, il_risk, source, updated_at)
    SELECT DISTINCT ON (x.pool_id) left(x.pool_id, 100), left(x.chain_id, 100), left(x.project, 100),
           left(x.symbol, 200), coalesce(x.underlying, '{}'), x.tvl_usd, x.apy, x.apy_base, x.apy_reward,
           coalesce(x.stablecoin, false), coalesce(x.il_risk, false), left(p_source, 64), now()
      FROM jsonb_to_recordset(p_pools) AS x(pool_id text, chain_id text, project text, symbol text,
                                            underlying text[], tvl_usd numeric, apy numeric, apy_base numeric,
                                            apy_reward numeric, stablecoin boolean, il_risk boolean)
     WHERE x.pool_id IS NOT NULL AND x.chain_id IS NOT NULL AND x.project IS NOT NULL AND x.symbol IS NOT NULL
       AND x.tvl_usd >= 0
     ORDER BY x.pool_id
    -- A pool another source also lists: the latest reading wins.
    ON CONFLICT (pool_id) DO UPDATE SET chain_id = EXCLUDED.chain_id, project = EXCLUDED.project,
      symbol = EXCLUDED.symbol, underlying = EXCLUDED.underlying, tvl_usd = EXCLUDED.tvl_usd, apy = EXCLUDED.apy,
      apy_base = EXCLUDED.apy_base, apy_reward = EXCLUDED.apy_reward, stablecoin = EXCLUDED.stablecoin,
      il_risk = EXCLUDED.il_risk, source = EXCLUDED.source, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.replace_yield_pools(text, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.replace_yield_pools(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.replace_yield_pools(text, jsonb) TO defigents_app;
