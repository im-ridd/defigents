-- market_candles (Agents 4-4, ADR 0044): GLOBAL hypertable of the strategies' market history, chunks of
-- 90 days; the app role only reads it, the worker writes through app.record_market_candles, owned by
-- defigents_refdata (ADR 0008).
SELECT create_hypertable('market_candles', by_range('start_at', INTERVAL '90 days'));
--> statement-breakpoint
ALTER TABLE market_candles ADD CONSTRAINT market_candles_names
  CHECK (interval IN ('15m', '1h', '4h', '1d') AND source IN ('hyperliquid', 'binance')
         AND length(market) BETWEEN 1 AND 200);
--> statement-breakpoint
ALTER TABLE market_candles ADD CONSTRAINT market_candles_prices
  CHECK (low > 0 AND low <= open AND low <= close AND high >= open AND high >= close AND volume >= 0);
--> statement-breakpoint
GRANT SELECT ON market_candles TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON market_candles TO defigents_refdata;
--> statement-breakpoint
-- Input: one series (source, market, interval) and its candles [{ start_at, open, high, low, close, volume }].
-- Only closed candles that start on their interval and whose prices hold together are kept; one already
-- stored is replaced. A malformed series is refused. Returns the candles written.
CREATE FUNCTION app.record_market_candles(p_source text, p_market text, p_interval text, p_candles jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    step interval;
    written integer;
  BEGIN
    step := CASE p_interval
      WHEN '15m' THEN INTERVAL '15 minutes'
      WHEN '1h' THEN INTERVAL '1 hour'
      WHEN '4h' THEN INTERVAL '4 hours'
      WHEN '1d' THEN INTERVAL '1 day'
    END;
    IF step IS NULL OR p_source IS NULL OR p_source NOT IN ('hyperliquid', 'binance')
       OR p_market IS NULL OR length(p_market) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'invalid candle series' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.market_candles AS c (market, interval, source, start_at, open, high, low, close, volume,
                                            updated_at)
    SELECT DISTINCT ON (x.start_at) p_market, p_interval, p_source, x.start_at, x.open, x.high, x.low, x.close,
           x.volume, now()
      FROM jsonb_to_recordset(p_candles) AS x(start_at timestamptz, open numeric, high numeric, low numeric,
                                              close numeric, volume numeric)
     WHERE x.start_at IS NOT NULL AND x.start_at + step <= now()
       AND mod(extract(epoch FROM x.start_at), extract(epoch FROM step)) = 0
       AND x.low > 0 AND x.low <= x.open AND x.low <= x.close AND x.high >= x.open AND x.high >= x.close
       AND x.volume >= 0
     ORDER BY x.start_at
    ON CONFLICT (market, interval, source, start_at) DO UPDATE SET open = EXCLUDED.open, high = EXCLUDED.high,
      low = EXCLUDED.low, close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.record_market_candles(text, text, text, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.record_market_candles(text, text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_market_candles(text, text, text, jsonb) TO defigents_app;
