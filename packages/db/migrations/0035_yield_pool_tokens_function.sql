-- Pools also carry the symbol and price of each underlying token (ADR 0020).
-- CREATE OR REPLACE keeps the owner (defigents_refdata) and the grants of 0032.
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
                                        source, updated_at)
    SELECT DISTINCT ON (x.pool_id) left(x.pool_id, 100), left(x.chain_id, 100), left(x.project, 100),
           left(x.symbol, 200), coalesce(x.underlying, '{}'), coalesce(x.underlying_symbols, '{}'),
           coalesce(x.underlying_prices, '{}'), x.tvl_usd, x.apy, x.apy_base, x.apy_reward,
           coalesce(x.stablecoin, false), coalesce(x.il_risk, false), left(p_source, 64), now()
      FROM jsonb_to_recordset(p_pools) AS x(pool_id text, chain_id text, project text, symbol text,
                                            underlying text[], underlying_symbols text[], underlying_prices numeric[],
                                            tvl_usd numeric, apy numeric, apy_base numeric, apy_reward numeric,
                                            stablecoin boolean, il_risk boolean)
     WHERE x.pool_id IS NOT NULL AND x.chain_id IS NOT NULL AND x.project IS NOT NULL AND x.symbol IS NOT NULL
       AND x.tvl_usd >= 0
     ORDER BY x.pool_id
    -- A pool another source also lists: the latest reading wins.
    ON CONFLICT (pool_id) DO UPDATE SET chain_id = EXCLUDED.chain_id, project = EXCLUDED.project,
      symbol = EXCLUDED.symbol, underlying = EXCLUDED.underlying, underlying_symbols = EXCLUDED.underlying_symbols,
      underlying_prices = EXCLUDED.underlying_prices, tvl_usd = EXCLUDED.tvl_usd, apy = EXCLUDED.apy,
      apy_base = EXCLUDED.apy_base, apy_reward = EXCLUDED.apy_reward, stablecoin = EXCLUDED.stablecoin,
      il_risk = EXCLUDED.il_risk, source = EXCLUDED.source, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
