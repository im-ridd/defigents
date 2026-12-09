-- Airdrop inbox (Fase 2 A2, ADR 0037). airdrop_posts keeps the posts of the curated channel and those
-- the operator pastes; airdrop_proposals what the language model read in them. Both GLOBAL: the app
-- role only reads them. The worker writes through the first three functions below (public channel
-- text only, like the prices of ADR 0008); the operator decides through the last two, which answer
-- nothing to any other account. All owned by the NOLOGIN role defigents_curator.
GRANT SELECT ON airdrop_posts, airdrop_proposals TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_posts, airdrop_proposals TO defigents_curator;
--> statement-breakpoint
CREATE SEQUENCE airdrop_manual_posts AS integer;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE airdrop_manual_posts TO defigents_curator;
--> statement-breakpoint

-- Input: [{ id, posted_at, text, url, reply_to }]. Stores the posts not stored yet: `pending` for the
-- model, `skipped` when they carry no text. Returns the posts stored.
CREATE FUNCTION app.airdrop_record_posts(p_source text, p_posts jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_source !~ '^[a-z]+:[A-Za-z0-9_]{1,64}$' THEN
      RETURN 0;
    END IF;
    INSERT INTO public.airdrop_posts (source, post_id, posted_at, text, url, reply_to, state)
    SELECT p_source, x.id, x.posted_at, left(coalesce(x.text, ''), 8000), x.url, x.reply_to,
           CASE WHEN btrim(coalesce(x.text, '')) = '' THEN 'skipped' ELSE 'pending' END
      FROM jsonb_to_recordset(p_posts) AS x(id integer, posted_at timestamptz, text text, url text, reply_to integer)
     WHERE x.id > 0 AND x.posted_at IS NOT NULL AND x.posted_at <= now() + INTERVAL '1 hour'
       AND (x.url IS NULL OR (x.url ~ '^https://' AND length(x.url) <= 2048))
    ON CONFLICT (source, post_id) DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- What the model read in a pending post. Input: [{ project_id, name, project }]; a project_id of a
-- card that no longer exists becomes null. Returns the proposals stored; null when the post is not
-- pending (already read by another run).
CREATE FUNCTION app.airdrop_save_reading(p_source text, p_post_id integer, p_kind text, p_summary text,
                                         p_proposals jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    UPDATE public.airdrop_posts
       SET state = 'read', kind = left(p_kind, 40), summary = left(p_summary, 1000), read_at = now(),
           last_error = NULL
     WHERE source = p_source AND post_id = p_post_id AND state = 'pending';
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.airdrop_proposals (source, post_id, project_id, name, project)
    SELECT p_source, p_post_id, p.id, x.name, x.project
      FROM jsonb_to_recordset(p_proposals) AS x(project_id uuid, name text, project jsonb)
      LEFT JOIN public.airdrop_projects p ON p.id = x.project_id
     WHERE length(x.name) BETWEEN 1 AND 80 AND jsonb_typeof(x.project) = 'object';
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- A failed reading of a pending post: after p_max_attempts the post is `failed` and left alone.
CREATE FUNCTION app.airdrop_record_reading_failure(p_source text, p_post_id integer, p_error text,
                                                   p_max_attempts integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.airdrop_posts
       SET attempts = attempts + 1, last_error = left(p_error, 500),
           state = CASE WHEN attempts + 1 >= p_max_attempts THEN 'failed' ELSE 'pending' END
     WHERE source = p_source AND post_id = p_post_id AND state = 'pending';
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- The operator approves (with the card it went to) or dismisses an open proposal.
CREATE FUNCTION app.airdrop_decide_proposal(p_id uuid, p_state text, p_project uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() OR p_state NOT IN ('approved', 'dismissed') THEN
      RETURN false;
    END IF;
    UPDATE public.airdrop_proposals
       SET state = p_state, decided_at = now(), project_id = coalesce(p_project, project_id)
     WHERE id = p_id AND state = 'open';
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- A post the operator pastes (an airdrop found elsewhere): stored pending under the source `manual`.
-- Returns its id; null when the caller is not the platform's own account.
CREATE FUNCTION app.airdrop_add_post(p_text text, p_url text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id integer;
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.airdrop_posts (source, post_id, posted_at, text, url, state)
    VALUES ('manual', nextval('public.airdrop_manual_posts'), now(), p_text, p_url, 'pending')
    RETURNING post_id INTO v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_record_posts(text, jsonb) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_save_reading(text, integer, text, text, jsonb) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_record_reading_failure(text, integer, text, integer) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_decide_proposal(uuid, text, uuid) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_add_post(text, text) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.airdrop_record_posts(text, jsonb),
  app.airdrop_save_reading(text, integer, text, text, jsonb),
  app.airdrop_record_reading_failure(text, integer, text, integer), app.airdrop_decide_proposal(uuid, text, uuid),
  app.airdrop_add_post(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.airdrop_record_posts(text, jsonb),
  app.airdrop_save_reading(text, integer, text, text, jsonb),
  app.airdrop_record_reading_failure(text, integer, text, integer), app.airdrop_decide_proposal(uuid, text, uuid),
  app.airdrop_add_post(text, text) TO defigents_app;
