-- Airdrops (Fase 2, ADR 0037). The catalog (airdrop_projects, airdrop_tasks, airdrop_updates) is
-- GLOBAL: the app role only reads it; the platform's own account (ADR 0031) writes it through the
-- definer functions below, owned by the NOLOGIN role defigents_curator, which answer nothing to
-- any other account. airdrop_tracking is a tenant table with forced RLS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_curator') THEN
    CREATE ROLE defigents_curator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT defigents_curator TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_curator;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.invite_allowed() TO defigents_curator;
--> statement-breakpoint
GRANT SELECT ON airdrop_projects, airdrop_tasks, airdrop_updates TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_projects, airdrop_tasks, airdrop_updates TO defigents_curator;
--> statement-breakpoint
ALTER TABLE airdrop_tracking ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE airdrop_tracking FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY airdrop_tracking_tenant ON airdrop_tracking FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_tracking TO defigents_app;
--> statement-breakpoint

-- Creates a card (p_id null) or replaces one, with its tasks: those given with the id of one of the
-- card's tasks keep it, the others are new, the card's tasks not given are removed. Input:
-- { name, ticker, category, status, chains, raised_usd, backers, cost, why, links, deadlines,
--   source_url, tasks: [{ id, title, url, repeat }] }. Returns the card's id; null when the caller
-- is not the platform's own account or the card does not exist.
CREATE FUNCTION app.airdrop_save(p_id uuid, p_card jsonb) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id uuid;
    v_tasks jsonb := coalesce(p_card->'tasks', '[]'::jsonb);
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN NULL;
    END IF;
    IF p_id IS NULL THEN
      INSERT INTO public.airdrop_projects (name, ticker, category, status, chains, raised_usd, backers, cost, why,
                                           links, deadlines, source_url)
      SELECT c.name, c.ticker, c.category, c.status, coalesce(c.chains, '{}'), c.raised_usd, coalesce(c.backers, '{}'),
             c.cost, coalesce(c.why, ''), coalesce(c.links, '[]'), coalesce(c.deadlines, '[]'), c.source_url
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text)
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.airdrop_projects p
         SET name = c.name, ticker = c.ticker, category = c.category, status = c.status,
             chains = coalesce(c.chains, '{}'), raised_usd = c.raised_usd, backers = coalesce(c.backers, '{}'),
             cost = c.cost, why = coalesce(c.why, ''), links = coalesce(c.links, '[]'),
             deadlines = coalesce(c.deadlines, '[]'), source_url = c.source_url, updated_at = now()
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text)
       WHERE p.id = p_id
      RETURNING p.id INTO v_id;
      IF v_id IS NULL THEN
        RETURN NULL;
      END IF;
    END IF;
    DELETE FROM public.airdrop_tasks t
     WHERE t.project_id = v_id
       AND t.id NOT IN (SELECT (e->>'id')::uuid FROM jsonb_array_elements(v_tasks) AS e WHERE e->>'id' IS NOT NULL);
    INSERT INTO public.airdrop_tasks AS t (id, project_id, position, title, url, repeat)
    SELECT coalesce((e.task->>'id')::uuid, gen_random_uuid()), v_id, e.n, e.task->>'title', e.task->>'url',
           coalesce(e.task->>'repeat', 'once')
      FROM jsonb_array_elements(v_tasks) WITH ORDINALITY AS e(task, n)
    ON CONFLICT (id) DO UPDATE
       SET position = EXCLUDED.position, title = EXCLUDED.title, url = EXCLUDED.url, repeat = EXCLUDED.repeat
     WHERE t.project_id = v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint
-- Removes a card with its tasks, its timeline and what every workspace noted about it.
CREATE FUNCTION app.airdrop_delete(p_id uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    DELETE FROM public.airdrop_projects WHERE id = p_id;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- Adds an update to a card's timeline. Null when the caller is not the platform's own account or
-- the card does not exist.
CREATE FUNCTION app.airdrop_add_update(p_project uuid, p_posted_at timestamptz, p_text text, p_source_url text)
  RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id uuid;
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.airdrop_updates (project_id, posted_at, text, source_url)
    SELECT p.id, p_posted_at, p_text, p_source_url FROM public.airdrop_projects p WHERE p.id = p_project
    RETURNING id INTO v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint
CREATE FUNCTION app.airdrop_delete_update(p_project uuid, p_id uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    DELETE FROM public.airdrop_updates WHERE id = p_id AND project_id = p_project;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_save(uuid, jsonb) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_delete(uuid) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_add_update(uuid, timestamptz, text, text) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_delete_update(uuid, uuid) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.airdrop_save(uuid, jsonb), app.airdrop_delete(uuid),
  app.airdrop_add_update(uuid, timestamptz, text, text), app.airdrop_delete_update(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.airdrop_save(uuid, jsonb), app.airdrop_delete(uuid),
  app.airdrop_add_update(uuid, timestamptz, text, text), app.airdrop_delete_update(uuid, uuid) TO defigents_app;
