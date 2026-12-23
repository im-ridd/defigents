-- funding_trials, funding_trial_equity, funding_trial_events (Agents 5, ADR 0045): GLOBAL tables of the
-- simulated funding bots of the platform's own account. The app role only reads them: the API starts
-- and stops a trial, the worker saves its steps, through three functions owned by the NOLOGIN role
-- defigents_strategist (ADR 0008).
ALTER TABLE funding_trials ADD CONSTRAINT funding_trials_values
  CHECK (status IN ('running', 'stopping', 'stopped') AND jsonb_typeof(config) = 'object'
         AND (status = 'stopped') = (stopped_at IS NOT NULL));
--> statement-breakpoint
ALTER TABLE funding_trial_events ADD CONSTRAINT funding_trial_events_values
  CHECK (kind IN ('started', 'stopped', 'opened', 'closed', 'transfer', 'skipped', 'error')
         AND length(message) BETWEEN 1 AND 500);
--> statement-breakpoint
GRANT SELECT ON funding_trials, funding_trial_equity, funding_trial_events TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON funding_trials, funding_trial_equity TO defigents_strategist;
--> statement-breakpoint
GRANT SELECT, INSERT ON funding_trial_events TO defigents_strategist;
--> statement-breakpoint
-- Starts a trial; at most ten are open at once. Returns whether it started.
CREATE FUNCTION app.start_funding_trial(p_id uuid, p_config jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_id IS NULL OR p_config IS NULL THEN
      RAISE EXCEPTION 'invalid funding trial' USING ERRCODE = '22023';
    END IF;
    -- One start at a time, so two together cannot both pass the count.
    PERFORM pg_advisory_xact_lock(hashtextextended('funding_trials', 0));
    IF (SELECT count(*) FROM public.funding_trials t WHERE t.status <> 'stopped') >= 10 THEN
      RETURN false;
    END IF;
    INSERT INTO public.funding_trials (id, config) VALUES (p_id, p_config) ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    IF written > 0 THEN
      INSERT INTO public.funding_trial_events (trial_id, at, kind, message)
      VALUES (p_id, now(), 'started', 'Started with simulated money');
    END IF;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
-- Asks the worker to close a running trial's positions and stop it. Returns whether it was running.
CREATE FUNCTION app.stop_funding_trial(p_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    UPDATE public.funding_trials SET status = 'stopping' WHERE id = p_id AND status = 'running';
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
-- Saves a step: p_step { at, state, equity, stopped, events: [{ kind, message, details }] }. The
-- equity is kept once an hour, the last one of the hour. A stopped trial is never changed. Returns
-- whether it was saved.
CREATE FUNCTION app.save_funding_step(p_id uuid, p_step jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    step_at timestamptz := (p_step ->> 'at')::timestamptz;
    ended boolean := coalesce((p_step ->> 'stopped')::boolean, false);
    written integer;
  BEGIN
    IF step_at IS NULL OR jsonb_typeof(p_step -> 'state') IS DISTINCT FROM 'object'
       OR (p_step ->> 'equity') IS NULL THEN
      RAISE EXCEPTION 'invalid funding step' USING ERRCODE = '22023';
    END IF;
    UPDATE public.funding_trials t
       SET state = p_step -> 'state', stepped_at = step_at,
           status = CASE WHEN ended THEN 'stopped' ELSE t.status END,
           stopped_at = CASE WHEN ended THEN step_at END
     WHERE t.id = p_id AND t.status <> 'stopped';
    GET DIAGNOSTICS written = ROW_COUNT;
    IF written = 0 THEN
      RETURN false;
    END IF;
    INSERT INTO public.funding_trial_equity (trial_id, at, equity)
    VALUES (p_id, date_trunc('hour', step_at), (p_step ->> 'equity')::numeric)
    ON CONFLICT (trial_id, at) DO UPDATE SET equity = EXCLUDED.equity;
    INSERT INTO public.funding_trial_events (trial_id, at, kind, message, details)
    SELECT p_id, step_at, e ->> 'kind', left(e ->> 'message', 500), coalesce(e -> 'details', '{}'::jsonb)
      FROM jsonb_array_elements(coalesce(p_step -> 'events', '[]'::jsonb)) AS e;
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.start_funding_trial(uuid, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.stop_funding_trial(uuid) OWNER TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.save_funding_step(uuid, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_strategist;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.start_funding_trial(uuid, jsonb), app.stop_funding_trial(uuid),
  app.save_funding_step(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.start_funding_trial(uuid, jsonb), app.stop_funding_trial(uuid),
  app.save_funding_step(uuid, jsonb) TO defigents_app;
