-- Who takes each coin at a deposit address, and whether a service vouches for the token (docs/piani/fase-swap-4.md,
-- S-4d). A worker still on the older code does not say either: nobody takes the coin until its list is read again.
-- CREATE OR REPLACE keeps owner and grants.
CREATE OR REPLACE FUNCTION app.save_swap_coins(p_coins jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_coins IS NULL OR jsonb_typeof(p_coins) <> 'array' OR jsonb_array_length(p_coins) > 5000 THEN
      RAISE EXCEPTION 'invalid swap coins' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.swap_coins AS saved
           (asset, symbol, decimals, network, logo_url, names, offered_by, taken_by, verified)
    SELECT x.asset, x.symbol, x.decimals, x.network, x.logo_url, x.names, x.offered_by,
           coalesce(x.taken_by, '{}'), coalesce(x.verified, true)
      FROM jsonb_to_recordset(p_coins) AS x(asset text, symbol text, decimals smallint, network text,
                                            logo_url text, names jsonb, offered_by text[], taken_by text[],
                                            verified boolean)
    ON CONFLICT (asset) DO UPDATE
      SET symbol = excluded.symbol, network = excluded.network, logo_url = excluded.logo_url,
          names = excluded.names, offered_by = excluded.offered_by, taken_by = excluded.taken_by,
          verified = excluded.verified, updated_at = now()
      WHERE saved.decimals = excluded.decimals;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- NEAR Intents takes what it lists: until the worker reads the lists again, a minute after it starts, these can be sent.
UPDATE swap_coins SET taken_by = '{near-intents}' WHERE 'near-intents' = ANY (offered_by);
