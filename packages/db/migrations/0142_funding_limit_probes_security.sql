-- funding_limit_probes (Agents 5-2, ADR 0045): a GLOBAL table of simulated limit orders. The app role
-- only reads it; the worker posts and settles through two functions of defigents_strategist (ADR 0008).
ALTER TABLE funding_limit_probes ADD CONSTRAINT funding_limit_probes_values
  CHECK (jsonb_typeof(posted) = 'object'
         AND (outcome IS NULL OR (jsonb_typeof(outcome) = 'object' AND settled_at IS NOT NULL)));
--> statement-breakpoint
GRANT SELECT ON funding_limit_probes TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON funding_limit_probes TO defigents_strategist;
--> statement-breakpoint
CREATE FUNCTION app.post_limit_probe(p_id uuid, p_at timestamptz, p_posted jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.funding_limit_probes (id, posted_at, posted) VALUES (p_id, p_at, p_posted)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
-- What became of a probe, once; a null outcome when the venues' trades are not there any more.
CREATE FUNCTION app.settle_limit_probe(p_id uuid, p_outcome jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    UPDATE public.funding_limit_probes SET outcome = p_outcome, settled_at = now()
     WHERE id = p_id AND settled_at IS NULL;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written > 0;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.post_limit_probe(uuid, timestamptz, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.settle_limit_probe(uuid, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_strategist;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.post_limit_probe(uuid, timestamptz, jsonb), app.settle_limit_probe(uuid, jsonb)
  FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.post_limit_probe(uuid, timestamptz, jsonb), app.settle_limit_probe(uuid, jsonb)
  TO defigents_app;
