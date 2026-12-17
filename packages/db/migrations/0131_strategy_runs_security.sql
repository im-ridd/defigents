-- strategy_runs (Agents 4-5, ADR 0044): GLOBAL table of the strategies' backtests. The app role only
-- reads it; the worker writes it through app.record_strategy_run, owned by the NOLOGIN role
-- defigents_strategist (ADR 0008), which touches nothing else.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_strategist') THEN
    CREATE ROLE defigents_strategist NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT defigents_strategist TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_strategist;
--> statement-breakpoint
ALTER TABLE strategy_runs ADD CONSTRAINT strategy_runs_names
  CHECK (strategy ~ '^[a-z][a-z0-9-]{1,47}$' AND version >= 1 AND length(market) BETWEEN 1 AND 200
         AND timeframe IN ('15m', '1h', '4h', '1d') AND status IN ('running', 'done', 'failed')
         AND origin IN ('operator', 'cli'));
--> statement-breakpoint
ALTER TABLE strategy_runs ADD CONSTRAINT strategy_runs_period
  CHECK (period_from < verify_from AND verify_from < period_to);
--> statement-breakpoint
ALTER TABLE strategy_runs ADD CONSTRAINT strategy_runs_outcome
  CHECK ((status = 'running' AND report IS NULL AND error IS NULL AND finished_at IS NULL)
         OR (status = 'done' AND report IS NOT NULL AND error IS NULL AND finished_at IS NOT NULL)
         OR (status = 'failed' AND report IS NULL AND length(error) BETWEEN 1 AND 500 AND finished_at IS NOT NULL));
--> statement-breakpoint
GRANT SELECT ON strategy_runs TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON strategy_runs TO defigents_strategist;
--> statement-breakpoint
-- A run starts (p_run: { strategy, version, market, timeframe, params, costs, period_from, verify_from,
-- period_to, origin }, status running) or ends (p_run: { status: done, report } or { status: failed,
-- error }). A run that already ended is never changed. Returns whether a row was written.
CREATE FUNCTION app.record_strategy_run(p_id uuid, p_run jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    next_status text := p_run ->> 'status';
    written integer;
  BEGIN
    IF p_id IS NULL OR p_run IS NULL OR next_status IS NULL THEN
      RAISE EXCEPTION 'invalid strategy run' USING ERRCODE = '22023';
    END IF;
    IF next_status = 'running' THEN
      INSERT INTO public.strategy_runs (id, strategy, version, market, timeframe, params, costs, period_from,
                                        verify_from, period_to, status, origin)
      VALUES (p_id, p_run ->> 'strategy', (p_run ->> 'version')::integer, p_run ->> 'market',
              p_run ->> 'timeframe', p_run -> 'params', p_run -> 'costs', (p_run ->> 'period_from')::timestamptz,
              (p_run ->> 'verify_from')::timestamptz, (p_run ->> 'period_to')::timestamptz, 'running',
              p_run ->> 'origin')
      ON CONFLICT (id) DO NOTHING;
    ELSE
      UPDATE public.strategy_runs
         SET status = next_status, report = p_run -> 'report', error = left(p_run ->> 'error', 500),
             finished_at = now()
       WHERE id = p_id AND strategy_runs.status = 'running';
    END IF;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.record_strategy_run(uuid, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_strategist;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.record_strategy_run(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_strategy_run(uuid, jsonb) TO defigents_app;
