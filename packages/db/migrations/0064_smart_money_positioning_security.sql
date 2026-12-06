-- Positioning (SM-2b, ADR 0033): what the best analysed candidates hold, and how a cohort is
-- positioned on each coin hour by hour. GLOBAL: the app role only reads it, the worker writes it
-- through the definer functions below, owned by the NOLOGIN role defigents_tracker.
SELECT create_hypertable('positioning_history', by_range('ts', INTERVAL '30 days'));
--> statement-breakpoint
ALTER TABLE positioning_history ADD CONSTRAINT positioning_history_cohort CHECK (cohort IN ('top'));
--> statement-breakpoint
ALTER TABLE positioning_history ADD CONSTRAINT positioning_history_counts
  CHECK (longs >= 0 AND shorts >= 0 AND long_usd >= 0 AND short_usd >= 0 AND traders >= 0);
--> statement-breakpoint
GRANT SELECT ON candidate_positions, positioning_history TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON candidate_positions, positioning_history TO defigents_tracker;
--> statement-breakpoint

-- The positions of the cohort as read now, replacing every stored one (an address that could not
-- be read this round has none until the next). Only candidates' addresses are kept.
-- Input: [{ address, asset, side, size, entry_price, value, unrealized_pnl, leverage, account_value }].
CREATE FUNCTION app.replace_candidate_positions(p_positions jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    DELETE FROM public.candidate_positions WHERE true;
    INSERT INTO public.candidate_positions (address, asset, side, size, entry_price, value, unrealized_pnl, leverage,
                                           account_value, read_at)
    SELECT DISTINCT ON (x.address, x.asset) x.address, left(x.asset, 200), x.side, x.size, x.entry_price, x.value,
           x.unrealized_pnl, x.leverage, x.account_value, now()
      FROM jsonb_to_recordset(p_positions) AS x(address text, asset text, side text, size numeric, entry_price numeric,
                                                value numeric, unrealized_pnl numeric, leverage numeric,
                                                account_value numeric)
      JOIN public.trader_candidates c ON c.address = x.address
     WHERE x.asset LIKE 'venue:hyperliquid/perp:%' AND x.side IN ('long', 'short') AND x.size > 0
       AND x.value IS NOT NULL AND x.unrealized_pnl IS NOT NULL AND x.account_value IS NOT NULL
     ORDER BY x.address, x.asset;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- How a cohort is positioned in the hour of p_ts: replaces the rows of that hour (the last reading
-- of the hour wins). Input: [{ asset, longs, shorts, long_usd, short_usd }]. Returns rows written.
CREATE FUNCTION app.record_positioning(p_ts timestamptz, p_cohort text, p_traders integer, p_rows jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_hour timestamptz := date_trunc('hour', p_ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    written integer;
  BEGIN
    DELETE FROM public.positioning_history WHERE cohort = p_cohort AND ts = v_hour;
    INSERT INTO public.positioning_history (ts, cohort, asset, longs, shorts, long_usd, short_usd, traders)
    SELECT DISTINCT ON (x.asset) v_hour, p_cohort, left(x.asset, 200), x.longs, x.shorts, x.long_usd, x.short_usd,
           p_traders
      FROM jsonb_to_recordset(p_rows) AS x(asset text, longs smallint, shorts smallint, long_usd numeric,
                                           short_usd numeric)
     WHERE x.asset LIKE 'venue:hyperliquid/perp:%' AND x.longs + x.shorts > 0
     ORDER BY x.asset;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.replace_candidate_positions(jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.record_positioning(timestamptz, text, integer, jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_tracker;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.replace_candidate_positions(jsonb),
  app.record_positioning(timestamptz, text, integer, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.replace_candidate_positions(jsonb),
  app.record_positioning(timestamptz, text, integer, jsonb) TO defigents_app;
