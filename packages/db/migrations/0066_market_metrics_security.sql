-- market_metrics (ADR 0034): GLOBAL hypertable of the market context, monthly chunks; the app role
-- only reads it, the worker writes through app.record_market_metrics, owned by defigents_refdata (ADR 0008).
SELECT create_hypertable('market_metrics', by_range('ts', INTERVAL '30 days'));
--> statement-breakpoint
ALTER TABLE market_metrics ADD CONSTRAINT market_metrics_names
  CHECK (metric ~ '^[a-z0-9-]{1,40}$' AND venue ~ '^[a-z0-9.-]{1,40}$' AND length(subject) BETWEEN 1 AND 120);
--> statement-breakpoint
GRANT SELECT ON market_metrics TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON market_metrics TO defigents_refdata;
--> statement-breakpoint
-- Input: [{ venue, metric, subject, value, at }]. Each figure is stored at the hour it was measured;
-- a figure of an hour already stored replaces it (the last reading of the hour wins). Figures from
-- the future or malformed are left out. Returns the rows written.
CREATE FUNCTION app.record_market_metrics(p_metrics jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.market_metrics AS m (metric, subject, venue, ts, value, updated_at)
    SELECT DISTINCT ON (x.metric, x.subject, x.venue, date_trunc('hour', x.at AT TIME ZONE 'UTC'))
           x.metric, x.subject, x.venue, date_trunc('hour', x.at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', x.value, now()
      FROM jsonb_to_recordset(p_metrics) AS x(venue text, metric text, subject text, value numeric, at timestamptz)
     WHERE x.metric ~ '^[a-z0-9-]{1,40}$' AND x.venue ~ '^[a-z0-9.-]{1,40}$'
       AND length(x.subject) BETWEEN 1 AND 120 AND x.value IS NOT NULL
       AND x.at IS NOT NULL AND x.at <= now() + INTERVAL '1 hour'
     ORDER BY x.metric, x.subject, x.venue, date_trunc('hour', x.at AT TIME ZONE 'UTC'), x.at DESC
    ON CONFLICT (metric, subject, venue, ts) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.record_market_metrics(jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.record_market_metrics(jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_market_metrics(jsonb) TO defigents_app;
