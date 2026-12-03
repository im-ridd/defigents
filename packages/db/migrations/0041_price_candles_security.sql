-- price_candles (ADR 0021): GLOBAL hypertable of chart candles, monthly chunks; the app role only reads
-- it, the worker writes through app.upsert_price_candles, owned by defigents_refdata (ADR 0008).
SELECT create_hypertable('price_candles', by_range('start_at', INTERVAL '30 days'));
--> statement-breakpoint
ALTER TABLE price_candles ADD CONSTRAINT price_candles_interval CHECK (interval IN ('1h', '1d'));
--> statement-breakpoint
GRANT SELECT ON price_candles TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON price_candles TO defigents_refdata;
--> statement-breakpoint
-- Input: [{ asset_id, interval, start_at, open, high, low, close }]. A candle already stored is replaced
-- (the newest one is still open); returns the candles written.
CREATE FUNCTION app.upsert_price_candles(p_source text, p_candles jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.price_candles AS c (asset_id, interval, start_at, open, high, low, close, source, updated_at)
    SELECT DISTINCT ON (x.asset_id, x.interval, x.start_at) left(x.asset_id, 200), x.interval, x.start_at, x.open,
           x.high, x.low, x.close, left(p_source, 64), now()
      FROM jsonb_to_recordset(p_candles) AS x(asset_id text, interval text, start_at timestamptz, open numeric,
                                              high numeric, low numeric, close numeric)
     WHERE x.asset_id IS NOT NULL AND x.interval IN ('1h', '1d') AND x.start_at IS NOT NULL
       AND x.low >= 0 AND x.low <= x.open AND x.low <= x.close AND x.high >= x.open AND x.high >= x.close
     ORDER BY x.asset_id, x.interval, x.start_at
    ON CONFLICT (asset_id, interval, start_at) DO UPDATE SET open = EXCLUDED.open, high = EXCLUDED.high,
      low = EXCLUDED.low, close = EXCLUDED.close, source = EXCLUDED.source, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.upsert_price_candles(text, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.upsert_price_candles(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.upsert_price_candles(text, jsonb) TO defigents_app;
