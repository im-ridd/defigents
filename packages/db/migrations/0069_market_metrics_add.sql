-- Liquidations (SM-2h, ADR 0035): hourly totals built from a stream, a little at a time. The worker
-- adds what it counted since its last write to the figure of that hour, through
-- app.add_market_metrics, owned by defigents_refdata like app.record_market_metrics (ADR 0008).
-- Input: [{ venue, metric, subject, value, at }]; each value is added to the figure of its hour (a
-- missing figure starts from it). Malformed figures or figures from the future are left out.
-- Returns the rows written.
CREATE FUNCTION app.add_market_metrics(p_metrics jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.market_metrics AS m (metric, subject, venue, ts, value, updated_at)
    SELECT x.metric, x.subject, x.venue, date_trunc('hour', x.at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', sum(x.value), now()
      FROM jsonb_to_recordset(p_metrics) AS x(venue text, metric text, subject text, value numeric, at timestamptz)
     WHERE x.metric ~ '^[a-z0-9-]{1,40}$' AND x.venue ~ '^[a-z0-9.-]{1,40}$'
       AND length(x.subject) BETWEEN 1 AND 120 AND x.value IS NOT NULL
       AND x.at IS NOT NULL AND x.at <= now() + INTERVAL '1 hour'
     GROUP BY x.metric, x.subject, x.venue, date_trunc('hour', x.at AT TIME ZONE 'UTC')
    ON CONFLICT (metric, subject, venue, ts) DO UPDATE SET value = m.value + EXCLUDED.value, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.add_market_metrics(jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.add_market_metrics(jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.add_market_metrics(jsonb) TO defigents_app;
