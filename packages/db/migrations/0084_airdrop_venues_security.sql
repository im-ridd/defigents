-- Fase 2 A5: what the workspace wallets did on a trading venue. venue_accounts and venue_fills are
-- tenant tables with forced RLS, written by the worker in the tenant's context and read by the API.
ALTER TABLE venue_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_accounts_tenant ON venue_accounts FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_accounts TO defigents_app;
--> statement-breakpoint
ALTER TABLE venue_fills ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_fills FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_fills_tenant ON venue_fills FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_fills TO defigents_app;
--> statement-breakpoint
-- The card's venue. airdrop_save is replaced in place (owner, grants and the revoke from PUBLIC stay as
-- migrations 0076 and 0080 set them) to store it too.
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
                                           contracts, venue)
      SELECT c.name, c.ticker, c.category, c.status, coalesce(c.chains, '{}'), c.raised_usd, coalesce(c.backers, '{}'),
             c.cost, coalesce(c.why, ''), coalesce(c.links, '[]'), coalesce(c.deadlines, '[]'), c.source_url,
             c.defillama_slug, c.coingecko_id, coalesce(c.contracts, '{}'), c.venue
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text, defillama_slug text, coingecko_id text,
                                          contracts text[], venue text)
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.airdrop_projects p
         SET name = c.name, ticker = c.ticker, category = c.category, status = c.status,
             chains = coalesce(c.chains, '{}'), raised_usd = c.raised_usd, backers = coalesce(c.backers, '{}'),
             cost = c.cost, why = coalesce(c.why, ''), links = coalesce(c.links, '[]'),
             deadlines = coalesce(c.deadlines, '[]'), source_url = c.source_url,
             defillama_slug = c.defillama_slug, coingecko_id = c.coingecko_id,
             contracts = coalesce(c.contracts, '{}'), venue = c.venue, updated_at = now()
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text, defillama_slug text, coingecko_id text,
                                          contracts text[], venue text)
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
