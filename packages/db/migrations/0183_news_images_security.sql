-- The pictures of the news (ADR 0066): GLOBAL and public like the posts. The app role reads them; the worker writes
-- through the functions below, owned by the NOLOGIN role defigents_curator.
GRANT SELECT ON news_images TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON news_images TO defigents_curator;
--> statement-breakpoint

-- Stores the picture of a kept post, once; null type and bytes for a picture that cannot be used. False when the
-- post is not in the news, or its picture was looked at already.
CREATE FUNCTION app.news_record_image(p_source text, p_post_id integer, p_mime text, p_bytes bytea) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    INSERT INTO public.news_images (source, post_id, mime, bytes)
    SELECT source, post_id, p_mime, p_bytes FROM public.news_posts
     WHERE source = p_source AND post_id = p_post_id AND state = 'kept'
    ON CONFLICT (source, post_id) DO NOTHING;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- Forgets the pictures stored more than p_days ago (a week at least). Returns how many.
CREATE FUNCTION app.news_forget_images(p_days integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    gone integer;
  BEGIN
    DELETE FROM public.news_images WHERE stored_at < now() - make_interval(days => greatest(p_days, 7));
    GET DIAGNOSTICS gone = ROW_COUNT;
    RETURN gone;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_record_image(text, integer, text, bytea) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_forget_images(integer) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.news_record_image(text, integer, text, bytea), app.news_forget_images(integer)
  FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.news_record_image(text, integer, text, bytea), app.news_forget_images(integer)
  TO defigents_app;
