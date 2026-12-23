-- strategy_versions (Agents 4-8, ADR 0044): GLOBAL table of the strategies' versions and their
-- stage. The app role only reads it. It is written by functions of the NOLOGIN role
-- defigents_strategist: the API registers the versions of the repository when it starts; stages and
-- results change only for the platform's own account (ADR 0031), one stage at a time, never back.
ALTER TABLE strategy_versions ADD CONSTRAINT strategy_versions_names
  CHECK (strategy ~ '^[a-z][a-z0-9-]{1,47}$' AND version >= 1
         AND stage IN ('draft', 'backtest', 'paper', 'live', 'published', 'retired'));
--> statement-breakpoint
ALTER TABLE strategy_versions ADD CONSTRAINT strategy_versions_dates
  CHECK ((stage <> 'published' OR published_at IS NOT NULL) AND (stage = 'retired') = (retired_at IS NOT NULL)
         AND (results IS NULL) = (results_at IS NULL));
--> statement-breakpoint
GRANT SELECT ON strategy_versions TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON strategy_versions TO defigents_strategist;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.invite_allowed() TO defigents_strategist;
--> statement-breakpoint
-- The versions that already run in paper on the operator's wallets when the stages arrive.
INSERT INTO strategy_versions (strategy, version, stage)
VALUES ('trend-following', 1, 'paper'), ('breakout', 1, 'paper'), ('support-resistance', 1, 'paper');
--> statement-breakpoint
-- A version of the repository: a new one starts as a draft; the definition of a known one follows
-- the repository until it goes to paper, and is frozen from then on. Returns whether a row changed.
CREATE FUNCTION app.register_strategy_version(p_strategy text, p_version integer, p_definition jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_definition IS NULL OR p_definition ->> 'id' IS DISTINCT FROM p_strategy
       OR p_definition ->> 'version' IS DISTINCT FROM p_version::text THEN
      RAISE EXCEPTION 'invalid strategy definition' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.strategy_versions AS v (strategy, version, definition)
    VALUES (p_strategy, p_version, p_definition)
    ON CONFLICT (strategy, version) DO UPDATE
      SET definition = excluded.definition,
          -- The first copy of a version is not a change of it.
          definition_at = CASE WHEN v.definition IS NULL THEN v.definition_at ELSE now() END
      WHERE v.definition IS NULL
         OR (v.stage IN ('draft', 'backtest') AND v.definition <> excluded.definition);
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
-- Moves a version from the stage the caller saw to the next one, or retires it, saving the results
-- it had (null keeps those already saved). A paper-only strategy never goes past paper. False when
-- the caller is not the platform's own account, the stage changed meanwhile, or the step is not one.
CREATE FUNCTION app.set_strategy_stage(p_strategy text, p_version integer, p_from text, p_to text, p_results jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    stages constant text[] := ARRAY['draft', 'backtest', 'paper', 'live', 'published'];
    written integer;
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    IF p_to = 'retired' THEN
      IF p_from = 'retired' THEN
        RETURN false;
      END IF;
    ELSIF array_position(stages, p_to) IS DISTINCT FROM array_position(stages, p_from) + 1 THEN
      RETURN false;
    END IF;
    UPDATE public.strategy_versions v
       SET stage = p_to, stage_since = now(),
           results = coalesce(p_results, v.results),
           results_at = CASE WHEN p_results IS NULL THEN v.results_at ELSE now() END,
           published_at = CASE WHEN p_to = 'published' THEN now() ELSE v.published_at END,
           retired_at = CASE WHEN p_to = 'retired' THEN now() END
     WHERE v.strategy = p_strategy AND v.version = p_version AND v.stage = p_from
       AND (p_to = 'retired'
            OR (v.definition IS NOT NULL
                AND (p_to NOT IN ('live', 'published') OR v.definition -> 'paperOnly' = 'false'::jsonb)));
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
-- Saves the operator's results of a version again; false for anyone else, or without the version.
CREATE FUNCTION app.save_strategy_results(p_strategy text, p_version integer, p_results jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_results IS NULL OR NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    UPDATE public.strategy_versions v
       SET results = p_results, results_at = now()
     WHERE v.strategy = p_strategy AND v.version = p_version;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.register_strategy_version(text, integer, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.set_strategy_stage(text, integer, text, text, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.save_strategy_results(text, integer, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_strategist;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.register_strategy_version(text, integer, jsonb),
  app.set_strategy_stage(text, integer, text, text, jsonb),
  app.save_strategy_results(text, integer, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.register_strategy_version(text, integer, jsonb),
  app.set_strategy_stage(text, integer, text, text, jsonb),
  app.save_strategy_results(text, integer, jsonb) TO defigents_app;
