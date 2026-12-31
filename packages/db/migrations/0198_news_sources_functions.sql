-- The channels of the news are chosen by the operator from the app (ADR 0066, docs/piani/fase-sistemazioni.md 5c). The
-- app role still only reads the table; it writes through the functions below, owned by defigents_curator.
GRANT INSERT, UPDATE ON news_sources TO defigents_curator;
--> statement-breakpoint

-- Adds a channel, or brings back one taken away or turned off. Its row keeps the first spelling: the posts point to it.
CREATE FUNCTION app.news_add_source(p_source text, p_title text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    INSERT INTO public.news_sources (source, title) VALUES (p_source, left(p_title, 80))
    ON CONFLICT (lower(source)) DO UPDATE SET title = excluded.title, enabled = true, removed_at = NULL;
  $$;
--> statement-breakpoint
-- Turns a channel on or off. False when it is not in the list.
CREATE FUNCTION app.news_turn_source(p_source text, p_enabled boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.news_sources SET enabled = p_enabled
     WHERE lower(source) = lower(p_source) AND removed_at IS NULL;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- Takes a channel away: no longer read nor shown, its posts stay. False when it is not in the list.
CREATE FUNCTION app.news_remove_source(p_source text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.news_sources SET removed_at = now()
     WHERE lower(source) = lower(p_source) AND removed_at IS NULL;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_add_source(text, text) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_turn_source(text, boolean) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_remove_source(text) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.news_add_source(text, text), app.news_turn_source(text, boolean),
  app.news_remove_source(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.news_add_source(text, text), app.news_turn_source(text, boolean),
  app.news_remove_source(text) TO defigents_app;
