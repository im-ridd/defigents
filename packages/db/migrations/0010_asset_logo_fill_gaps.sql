-- Logos fill gaps instead of replacing (ADR 0012): balance providers usually describe a token
-- first, price providers may add a generic icon later and must not override a better logo.
-- CREATE OR REPLACE keeps the owner (defigents_refdata), search_path and grants of 0006.
CREATE OR REPLACE FUNCTION app.upsert_assets(p_assets jsonb) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH input AS (
      SELECT DISTINCT ON (x.id) x.*
        FROM jsonb_to_recordset(p_assets) AS x(id text, chain_id text, symbol text, name text,
                                                decimals integer, logo_url text, spam boolean, source text)
       WHERE x.id IS NOT NULL AND x.chain_id IS NOT NULL AND x.source IS NOT NULL
         AND starts_with(x.id, x.chain_id || '/')
         AND (x.decimals IS NULL OR x.decimals BETWEEN 0 AND 255)
       ORDER BY x.id
    ), written AS (
      INSERT INTO public.assets AS a (id, chain_id, symbol, name, decimals, logo_url, spam, source, updated_at)
      SELECT id, chain_id, left(symbol, 64), left(name, 200), decimals, left(logo_url, 1000), spam,
             left(source, 64), now()
        FROM input
      ON CONFLICT (id) DO UPDATE SET
        symbol = coalesce(EXCLUDED.symbol, a.symbol),
        name = coalesce(EXCLUDED.name, a.name),
        decimals = coalesce(a.decimals, EXCLUDED.decimals),
        logo_url = coalesce(a.logo_url, EXCLUDED.logo_url),
        spam = coalesce(EXCLUDED.spam, a.spam),
        source = EXCLUDED.source,
        updated_at = now()
      RETURNING 1
    )
    SELECT count(*)::integer FROM written
  $$;
