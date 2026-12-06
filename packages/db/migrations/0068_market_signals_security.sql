-- market_signals (SM-2d): GLOBAL table of the market signals that fired; the app role only reads it,
-- the worker writes through app.record_market_signals, owned by defigents_refdata (ADR 0008).
ALTER TABLE market_signals ADD CONSTRAINT market_signals_values
  CHECK (kind ~ '^[a-z0-9-]{1,40}$' AND length(subject) BETWEEN 1 AND 40 AND direction IN ('up', 'down') AND price > 0);
--> statement-breakpoint
GRANT SELECT ON market_signals TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON market_signals TO defigents_refdata;
--> statement-breakpoint
-- Input: [{ kind, subject, direction, price, facts, at }]. One row per rule, coin and UTC day: the first
-- reading of the day that fires it is kept, with its hour and price. Returns the rows written.
CREATE FUNCTION app.record_market_signals(p_signals jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.market_signals AS s (kind, subject, day, detected_at, direction, price, facts)
    SELECT DISTINCT ON (x.kind, x.subject, (x.at AT TIME ZONE 'UTC')::date)
           x.kind, x.subject, (x.at AT TIME ZONE 'UTC')::date,
           date_trunc('hour', x.at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', x.direction, x.price,
           coalesce(x.facts, '{}'::jsonb)
      FROM jsonb_to_recordset(p_signals) AS x(kind text, subject text, direction text, price numeric, facts jsonb,
                                              at timestamptz)
     WHERE x.kind ~ '^[a-z0-9-]{1,40}$' AND length(x.subject) BETWEEN 1 AND 40 AND x.direction IN ('up', 'down')
       AND x.price > 0 AND x.at IS NOT NULL AND x.at <= now() + INTERVAL '1 hour'
       AND (x.facts IS NULL OR jsonb_typeof(x.facts) = 'object')
     ORDER BY x.kind, x.subject, (x.at AT TIME ZONE 'UTC')::date, x.at
    ON CONFLICT (kind, subject, day) DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.record_market_signals(jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.record_market_signals(jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_market_signals(jsonb) TO defigents_app;
