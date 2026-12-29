-- trade_ideas (Agents 14, ADR 0064): GLOBAL table of the entries the app suggested. The app role only reads it; the
-- worker writes it through two functions owned by the NOLOGIN role defigents_strategist (ADR 0008). An idea's plan
-- never changes, and neither does one that ended: what is measured later must be what was said then.
ALTER TABLE trade_ideas ADD CONSTRAINT trade_ideas_names
  CHECK (signal IN ('range-break', 'breakout', 'nearest-level') AND coin ~ '^[A-Za-z0-9]{1,20}$'
         AND ending IN ('target', 'stop', 'trailing', 'exit', 'time')
         AND jsonb_typeof(facts) = 'object' AND jsonb_typeof(progress) = 'object'
         AND (until IS NULL OR until > at) AND ("trailing" IS NULL OR "trailing" > 0)
         AND (ended_at IS NULL OR ended_at > at) AND (exit IS NULL OR exit > 0));
--> statement-breakpoint
GRANT SELECT ON trade_ideas TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON trade_ideas TO defigents_strategist;
--> statement-breakpoint
-- Adds an idea: { signal, coin, side, at, entry, stop, target, until, trailing, facts, progress }. Returns whether it
-- was added: not when it is already there, nor while the same signal has an open one on that coin.
CREATE FUNCTION app.open_trade_idea(p_idea jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_idea IS NULL OR jsonb_typeof(p_idea) <> 'object' THEN
      RAISE EXCEPTION 'invalid trade idea' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.trade_ideas (signal, coin, side, at, entry, stop, target, until, "trailing", facts,
                                    progress)
    VALUES (p_idea ->> 'signal', p_idea ->> 'coin', p_idea ->> 'side', (p_idea ->> 'at')::timestamptz,
            (p_idea ->> 'entry')::numeric, (p_idea ->> 'stop')::numeric, (p_idea ->> 'target')::numeric,
            (p_idea ->> 'until')::timestamptz, (p_idea ->> 'trailing')::double precision, p_idea -> 'facts',
            p_idea -> 'progress')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
-- Saves how far an open idea was followed, and how it ended if it did: { progress, end: { ending, at, exit, result } or
-- null }. Returns whether it was still open.
CREATE FUNCTION app.follow_trade_idea(p_id uuid, p_step jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_end jsonb := nullif(p_step -> 'end', 'null'::jsonb);
    written integer;
  BEGIN
    IF p_id IS NULL OR jsonb_typeof(p_step -> 'progress') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'invalid trade idea step' USING ERRCODE = '22023';
    END IF;
    UPDATE public.trade_ideas t
       SET progress = p_step -> 'progress', ending = v_end ->> 'ending', ended_at = (v_end ->> 'at')::timestamptz,
           exit = (v_end ->> 'exit')::numeric, result = (v_end ->> 'result')::double precision
     WHERE t.id = p_id AND t.ending IS NULL;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.open_trade_idea(jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.follow_trade_idea(uuid, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_strategist;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.open_trade_idea(jsonb), app.follow_trade_idea(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.open_trade_idea(jsonb), app.follow_trade_idea(uuid, jsonb) TO defigents_app;
