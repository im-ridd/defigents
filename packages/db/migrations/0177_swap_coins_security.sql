-- swap_coins (docs/piani/fase-swap-4.md, ADR 0065): a GLOBAL table, no tenant data. The app role only reads it;
-- the worker writes the services' lists through app.save_swap_coins, owned by defigents_refdata (ADR 0008).
GRANT SELECT ON swap_coins TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON swap_coins TO defigents_refdata;
--> statement-breakpoint
-- Saves the coins of the lists; one already there keeps its decimals for ever, or the amounts of the swaps made
-- with it would change: the same coin with other decimals is left as it was. Returns the rows written.
CREATE FUNCTION app.save_swap_coins(p_coins jsonb)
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
    INSERT INTO public.swap_coins AS saved (asset, symbol, decimals, network, logo_url, names, offered_by)
    SELECT x.asset, x.symbol, x.decimals, x.network, x.logo_url, x.names, x.offered_by
      FROM jsonb_to_recordset(p_coins) AS x(asset text, symbol text, decimals smallint, network text,
                                            logo_url text, names jsonb, offered_by text[])
    ON CONFLICT (asset) DO UPDATE
      SET symbol = excluded.symbol, network = excluded.network, logo_url = excluded.logo_url,
          names = excluded.names, offered_by = excluded.offered_by, updated_at = now()
      WHERE saved.decimals = excluded.decimals;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.save_swap_coins(jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.save_swap_coins(jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.save_swap_coins(jsonb) TO defigents_app;
