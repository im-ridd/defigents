-- News from public channels (ADR 0066). Three GLOBAL tables with public text only: the app role reads them; the
-- worker writes through the functions below, owned by the NOLOGIN role defigents_curator like the airdrop inbox.
GRANT SELECT ON news_sources, news_stories, news_posts TO defigents_app;
--> statement-breakpoint
GRANT SELECT ON news_sources TO defigents_curator;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON news_stories, news_posts TO defigents_curator;
--> statement-breakpoint
-- The first four channels, chosen by the user on 2026-12-29.
INSERT INTO news_sources (source, title) VALUES
  ('telegram:news_crypto', 'News Crypto'),
  ('telegram:WatcherGuru', 'Watcher Guru'),
  ('telegram:cointelegraph', 'Cointelegraph'),
  ('telegram:TheCryptoGateway', 'The Crypto Gateway');
--> statement-breakpoint

-- Input: [{ id, posted_at, text, url, image_url }]. Stores the posts of a known source not stored yet, waiting to be
-- read. Returns the posts stored.
CREATE FUNCTION app.news_record_posts(p_source text, p_posts jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    INSERT INTO public.news_posts (source, post_id, posted_at, text, url, image_url)
    SELECT s.source, x.id, x.posted_at, left(coalesce(x.text, ''), 8000), x.url,
           CASE WHEN x.image_url ~ '^https://' AND length(x.image_url) <= 2048 THEN x.image_url END
      FROM jsonb_to_recordset(p_posts) AS x(id integer, posted_at timestamptz, text text, url text, image_url text)
      JOIN public.news_sources s ON s.source = p_source
     WHERE x.id > 0 AND x.posted_at <= now() + INTERVAL '1 hour' AND x.url ~ '^https://' AND length(x.url) <= 2048
    ON CONFLICT (source, post_id) DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- A waiting post left out of the news, with the reason. False when it is no longer waiting.
CREATE FUNCTION app.news_leave_out(p_source text, p_post_id integer, p_reason text, p_by_model boolean)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.news_posts
       SET state = 'left_out', reason = p_reason, by_model = p_by_model, read_at = now(), last_error = NULL
     WHERE source = p_source AND post_id = p_post_id AND state = 'pending';
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- A waiting post kept, always read by the model: in the story given, or in a new one. A story told again takes the
-- new source's date, its coins and the higher importance; its words stay. Returns the story; null when the post is
-- no longer waiting.
CREATE FUNCTION app.news_keep(p_source text, p_post_id integer, p_story_id uuid, p_story jsonb) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_posted timestamptz;
    v_story uuid;
    v_coins text[] := ARRAY(SELECT jsonb_array_elements_text(p_story -> 'coins'));
  BEGIN
    SELECT posted_at INTO v_posted FROM public.news_posts
     WHERE source = p_source AND post_id = p_post_id AND state = 'pending' FOR UPDATE;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    UPDATE public.news_stories
       SET first_posted_at = least(first_posted_at, v_posted), last_posted_at = greatest(last_posted_at, v_posted),
           importance = greatest(importance, (p_story ->> 'importance')::smallint),
           coins = (SELECT coalesce(array_agg(DISTINCT c), '{}') FROM unnest(coins || v_coins) AS c)
     WHERE id = p_story_id
    RETURNING id INTO v_story;
    IF v_story IS NULL THEN
      INSERT INTO public.news_stories (title, summary, topic, reach, importance, coins, first_posted_at, last_posted_at)
      VALUES (p_story ->> 'title', p_story ->> 'summary', p_story ->> 'topic', p_story ->> 'reach',
              (p_story ->> 'importance')::smallint, v_coins, v_posted, v_posted)
      RETURNING id INTO v_story;
    END IF;
    UPDATE public.news_posts
       SET state = 'kept', story_id = v_story, by_model = true, read_at = now(), last_error = NULL
     WHERE source = p_source AND post_id = p_post_id;
    RETURN v_story;
  END
  $$;
--> statement-breakpoint
-- A failed reading of a waiting post: after p_max_attempts the post is `failed` and left alone.
CREATE FUNCTION app.news_record_failure(p_source text, p_post_id integer, p_error text, p_max_attempts integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.news_posts
       SET attempts = attempts + 1, last_error = left(p_error, 500),
           state = CASE WHEN attempts + 1 >= p_max_attempts THEN 'failed' ELSE 'pending' END
     WHERE source = p_source AND post_id = p_post_id AND state = 'pending';
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_record_posts(text, jsonb) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_leave_out(text, integer, text, boolean) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_keep(text, integer, uuid, jsonb) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.news_record_failure(text, integer, text, integer) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.news_record_posts(text, jsonb), app.news_leave_out(text, integer, text, boolean),
  app.news_keep(text, integer, uuid, jsonb), app.news_record_failure(text, integer, text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.news_record_posts(text, jsonb), app.news_leave_out(text, integer, text, boolean),
  app.news_keep(text, integer, uuid, jsonb), app.news_record_failure(text, integer, text, integer) TO defigents_app;
