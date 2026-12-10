-- Fase 2 A8 (ADR 0038): curated cards. airdrop_logos is GLOBAL like the rest of the catalog: the app
-- role only reads it, the platform's own account writes it through the definer functions below.
-- airdrop_points is a tenant table with forced RLS. airdrop_save is replaced in place (owner, grants
-- and the revoke from PUBLIC stay as migrations 0076 and 0080 set them) to store the new fields.
GRANT SELECT ON airdrop_logos TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_logos TO defigents_curator;
--> statement-breakpoint
ALTER TABLE airdrop_points ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE airdrop_points FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY airdrop_points_tenant ON airdrop_points FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_points TO defigents_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.airdrop_save(p_id uuid, p_card jsonb) RETURNS uuid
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
                                           links, deadlines, source_url, defillama_slug, coingecko_id,
                                           contracts, venue, tagline, priority, risks, requirements, capital,
                                           time_needed, key_facts, reviewed_at, published)
      SELECT c.name, c.ticker, c.category, c.status, coalesce(c.chains, '{}'), c.raised_usd, coalesce(c.backers, '{}'),
             c.cost, coalesce(c.why, ''), coalesce(c.links, '[]'), coalesce(c.deadlines, '[]'), c.source_url,
             c.defillama_slug, c.coingecko_id, coalesce(c.contracts, '{}'), c.venue, c.tagline, c.priority,
             coalesce(c.risks, '{}'), coalesce(c.requirements, '{}'), c.capital, c.time_needed,
             coalesce(c.key_facts, '[]'), c.reviewed_at, coalesce(c.published, false)
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text, defillama_slug text, coingecko_id text,
                                          contracts text[], venue text, tagline text, priority text, risks text[],
                                          requirements text[], capital text, time_needed text, key_facts jsonb,
                                          reviewed_at date, published boolean)
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.airdrop_projects p
         SET name = c.name, ticker = c.ticker, category = c.category, status = c.status,
             chains = coalesce(c.chains, '{}'), raised_usd = c.raised_usd, backers = coalesce(c.backers, '{}'),
             cost = c.cost, why = coalesce(c.why, ''), links = coalesce(c.links, '[]'),
             deadlines = coalesce(c.deadlines, '[]'), source_url = c.source_url,
             defillama_slug = c.defillama_slug, coingecko_id = c.coingecko_id,
             contracts = coalesce(c.contracts, '{}'), venue = c.venue, tagline = c.tagline, priority = c.priority,
             risks = coalesce(c.risks, '{}'), requirements = coalesce(c.requirements, '{}'), capital = c.capital,
             time_needed = c.time_needed, key_facts = coalesce(c.key_facts, '[]'), reviewed_at = c.reviewed_at,
             published = coalesce(c.published, p.published), updated_at = now()
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text, defillama_slug text, coingecko_id text,
                                          contracts text[], venue text, tagline text, priority text, risks text[],
                                          requirements text[], capital text, time_needed text, key_facts jsonb,
                                          reviewed_at date, published boolean)
       WHERE p.id = p_id
      RETURNING p.id INTO v_id;
      IF v_id IS NULL THEN
        RETURN NULL;
      END IF;
    END IF;
    DELETE FROM public.airdrop_tasks t
     WHERE t.project_id = v_id
       AND t.id NOT IN (SELECT (e->>'id')::uuid FROM jsonb_array_elements(v_tasks) AS e WHERE e->>'id' IS NOT NULL);
    INSERT INTO public.airdrop_tasks AS t (id, project_id, position, title, url, repeat, kind)
    SELECT coalesce((e.task->>'id')::uuid, gen_random_uuid()), v_id, e.n, e.task->>'title', e.task->>'url',
           coalesce(e.task->>'repeat', 'once'), coalesce(e.task->>'kind', 'other')
      FROM jsonb_array_elements(v_tasks) WITH ORDINALITY AS e(task, n)
    ON CONFLICT (id) DO UPDATE
       SET position = EXCLUDED.position, title = EXCLUDED.title, url = EXCLUDED.url, repeat = EXCLUDED.repeat,
           kind = EXCLUDED.kind
     WHERE t.project_id = v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint
-- Publishes a draft (true) or takes a card back to draft (false). False when the caller is not the
-- platform's own account or the card does not exist.
CREATE FUNCTION app.airdrop_publish(p_id uuid, p_published boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    UPDATE public.airdrop_projects SET published = p_published, updated_at = now() WHERE id = p_id;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- Sets a card's logo (the checks of the table hold its type and size). False when the caller is not
-- the platform's own account or the card does not exist.
CREATE FUNCTION app.airdrop_set_logo(p_project uuid, p_mime text, p_bytes bytea) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.airdrop_logos AS l (project_id, mime, bytes, updated_at)
    SELECT p.id, p_mime, p_bytes, now() FROM public.airdrop_projects p WHERE p.id = p_project
    ON CONFLICT (project_id) DO UPDATE SET mime = EXCLUDED.mime, bytes = EXCLUDED.bytes, updated_at = now();
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
CREATE FUNCTION app.airdrop_delete_logo(p_project uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    DELETE FROM public.airdrop_logos WHERE project_id = p_project;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_publish(uuid, boolean) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_set_logo(uuid, text, bytea) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_delete_logo(uuid) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.airdrop_publish(uuid, boolean), app.airdrop_set_logo(uuid, text, bytea),
  app.airdrop_delete_logo(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.airdrop_publish(uuid, boolean), app.airdrop_set_logo(uuid, text, bytea),
  app.airdrop_delete_logo(uuid) TO defigents_app;
