-- Project facts (Fase 2 A3, ADR 0037). airdrop_facts is GLOBAL like the cards: the app role only reads
-- it; the worker writes it through app.airdrop_save_facts (public DefiLlama data only, like the prices
-- of ADR 0008), owned by the NOLOGIN role defigents_curator. app.airdrop_save now also keeps the
-- card's DefiLlama and CoinGecko ids; CREATE OR REPLACE keeps its owner and grants.
GRANT SELECT ON airdrop_facts TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_facts TO defigents_curator;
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
                                           links, deadlines, source_url, defillama_slug, coingecko_id)
      SELECT c.name, c.ticker, c.category, c.status, coalesce(c.chains, '{}'), c.raised_usd, coalesce(c.backers, '{}'),
             c.cost, coalesce(c.why, ''), coalesce(c.links, '[]'), coalesce(c.deadlines, '[]'), c.source_url,
             c.defillama_slug, c.coingecko_id
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text, defillama_slug text, coingecko_id text)
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.airdrop_projects p
         SET name = c.name, ticker = c.ticker, category = c.category, status = c.status,
             chains = coalesce(c.chains, '{}'), raised_usd = c.raised_usd, backers = coalesce(c.backers, '{}'),
             cost = c.cost, why = coalesce(c.why, ''), links = coalesce(c.links, '[]'),
             deadlines = coalesce(c.deadlines, '[]'), source_url = c.source_url,
             defillama_slug = c.defillama_slug, coingecko_id = c.coingecko_id, updated_at = now()
        FROM jsonb_to_record(p_card) AS c(name text, ticker text, category text, status text, chains text[],
                                          raised_usd numeric, backers text[], cost text, why text, links jsonb,
                                          deadlines jsonb, source_url text, defillama_slug text, coingecko_id text)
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

-- Input: null to forget what was known, or { defillama_slug, defillama_name, matched_by, tvl_usd,
-- tvl_change_30d, first_tvl_at, raises, hacks, coingecko_id, token_symbol, token_price_usd,
-- market_cap_usd }. Replaces the facts of a card; false when the card does not exist.
CREATE FUNCTION app.airdrop_save_facts(p_project uuid, p_facts jsonb) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF p_facts IS NULL OR jsonb_typeof(p_facts) <> 'object' THEN
      DELETE FROM public.airdrop_facts WHERE project_id = p_project;
      RETURN EXISTS (SELECT 1 FROM public.airdrop_projects WHERE id = p_project);
    END IF;
    INSERT INTO public.airdrop_facts AS a (project_id, defillama_slug, defillama_name, matched_by, tvl_usd,
                                           tvl_change_30d, first_tvl_at, raises, hacks, coingecko_id, token_symbol,
                                           token_price_usd, market_cap_usd, checked_at)
    SELECT p.id, f.defillama_slug, left(f.defillama_name, 200), f.matched_by, f.tvl_usd, f.tvl_change_30d,
           f.first_tvl_at,
           CASE WHEN jsonb_typeof(f.raises) = 'array' THEN f.raises ELSE '[]'::jsonb END,
           CASE WHEN jsonb_typeof(f.hacks) = 'array' THEN f.hacks ELSE '[]'::jsonb END,
           f.coingecko_id, left(f.token_symbol, 20), f.token_price_usd, f.market_cap_usd, now()
      FROM public.airdrop_projects p,
           jsonb_to_record(p_facts) AS f(defillama_slug text, defillama_name text, matched_by text, tvl_usd numeric,
                                         tvl_change_30d numeric, first_tvl_at timestamptz, raises jsonb, hacks jsonb,
                                         coingecko_id text, token_symbol text, token_price_usd numeric,
                                         market_cap_usd numeric)
     WHERE p.id = p_project
    ON CONFLICT (project_id) DO UPDATE
       SET defillama_slug = EXCLUDED.defillama_slug, defillama_name = EXCLUDED.defillama_name,
           matched_by = EXCLUDED.matched_by, tvl_usd = EXCLUDED.tvl_usd, tvl_change_30d = EXCLUDED.tvl_change_30d,
           first_tvl_at = EXCLUDED.first_tvl_at, raises = EXCLUDED.raises, hacks = EXCLUDED.hacks,
           coingecko_id = EXCLUDED.coingecko_id, token_symbol = EXCLUDED.token_symbol,
           token_price_usd = EXCLUDED.token_price_usd, market_cap_usd = EXCLUDED.market_cap_usd,
           checked_at = EXCLUDED.checked_at;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_save_facts(uuid, jsonb) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.airdrop_save_facts(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.airdrop_save_facts(uuid, jsonb) TO defigents_app;
