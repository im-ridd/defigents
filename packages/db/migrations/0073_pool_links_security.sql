-- pool_links (ADR 0036) is global reference data (ADR 0008): the app role only reads it; the worker
-- saves what it asked through app.save_pool_links.
GRANT SELECT ON pool_links TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON pool_links TO defigents_refdata;
--> statement-breakpoint
ALTER TABLE pool_links ADD CONSTRAINT pool_links_https CHECK (url IS NULL OR (url LIKE 'https://%' AND length(url) <= 2048));
--> statement-breakpoint
-- Input: [{ pool_id, url }], url null when the pool has no page. Saves each pool as checked now
-- (only https links up to 2048 characters are kept) and forgets the links of pools no longer listed.
-- Returns the pools saved.
CREATE FUNCTION app.save_pool_links(p_source text, p_links jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.pool_links AS l (pool_id, url, source, checked_at)
    SELECT DISTINCT ON (x.pool_id) left(x.pool_id, 100),
           CASE WHEN x.url LIKE 'https://%' AND length(x.url) <= 2048 THEN x.url END, left(p_source, 64), now()
      FROM jsonb_to_recordset(p_links) AS x(pool_id text, url text)
     WHERE x.pool_id IS NOT NULL
     ORDER BY x.pool_id
    ON CONFLICT (pool_id) DO UPDATE SET url = EXCLUDED.url, source = EXCLUDED.source, checked_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    DELETE FROM public.pool_links l WHERE NOT EXISTS (SELECT 1 FROM public.yield_pools p WHERE p.pool_id = l.pool_id);
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.save_pool_links(text, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.save_pool_links(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.save_pool_links(text, jsonb) TO defigents_app;
