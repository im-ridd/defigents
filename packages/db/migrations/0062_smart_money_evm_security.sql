-- Smart money on EVM chains and Nansen's lists (ADR 0032, block SM-1c): global tables, read-only for the
-- app role, written by the worker through definer functions owned by defigents_tracker.
GRANT SELECT ON tracked_balances, tracked_sync, smart_money_lists TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON tracked_balances, tracked_sync, smart_money_lists TO defigents_tracker;
--> statement-breakpoint
-- The EVM chains where the address is active.
CREATE FUNCTION app.save_tracked_chains(p_address text, p_chains text[]) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.tracked_addresses
       SET evm_chains = p_chains[1:100], chains_checked_at = now(), evm_error = NULL, evm_error_at = NULL
     WHERE address = p_address
  $$;
--> statement-breakpoint
-- The EVM balances as read now, replacing the old ones.
-- Input: [{ chain_id, asset, quantity, price_usd, value_usd }]. Returns the balances written.
CREATE FUNCTION app.save_tracked_balances(p_address text, p_balances jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    UPDATE public.tracked_addresses SET balances_at = now(), evm_error = NULL, evm_error_at = NULL
     WHERE address = p_address;
    IF NOT FOUND THEN
      RETURN 0;
    END IF;
    DELETE FROM public.tracked_balances WHERE address = p_address;
    INSERT INTO public.tracked_balances (address, chain_id, asset, quantity, price_usd, value_usd, updated_at)
    SELECT DISTINCT ON (x.asset) p_address, left(x.chain_id, 80), left(x.asset, 200), x.quantity, x.price_usd,
           x.value_usd, now()
      FROM jsonb_to_recordset(p_balances) AS x(chain_id text, asset text, quantity numeric, price_usd numeric,
                                               value_usd numeric)
     WHERE x.chain_id LIKE 'eip155:%' AND x.asset LIKE x.chain_id || '/%' AND x.quantity > 0
     ORDER BY x.asset;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- One history step on a chain: its moves and the adapter's progress, together.
-- Input: [{ ts, ref, kind, asset, quantity, price, value_usd, hash, approximate }]. Returns the moves written.
CREATE FUNCTION app.record_evm_moves(p_address text, p_chain text, p_events jsonb, p_state text, p_complete boolean)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_chain NOT LIKE 'eip155:%' OR NOT EXISTS (SELECT 1 FROM public.tracked_addresses WHERE address = p_address)
    THEN
      RETURN 0;
    END IF;
    INSERT INTO public.tracked_sync AS s (address, chain_id, state, complete, last_error, synced_at, updated_at)
    VALUES (p_address, left(p_chain, 80), p_state, p_complete, NULL, now(), now())
    ON CONFLICT (address, chain_id) DO UPDATE SET state = EXCLUDED.state, complete = EXCLUDED.complete,
      last_error = NULL, synced_at = now(), updated_at = now();
    INSERT INTO public.tracked_events (ts, address, source, ref, kind, asset, quantity, price, value_usd, hash,
                                       approximate)
    SELECT x.ts, p_address, p_chain, left(x.ref, 300), x.kind, left(x.asset, 200), x.quantity, x.price, x.value_usd,
           left(x.hash, 100), coalesce(x.approximate, false)
      FROM jsonb_to_recordset(p_events) AS x(ts timestamptz, ref text, kind text, asset text, quantity numeric,
                                             price numeric, value_usd numeric, hash text, approximate boolean)
     WHERE x.ts IS NOT NULL AND x.ref IS NOT NULL AND x.kind IN ('swap', 'send', 'receive')
       AND x.asset LIKE p_chain || '/%' AND x.quantity <> 0
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- A failed EVM reading: of one chain's history (p_chain given) or of the chains or balances (p_chain null).
CREATE FUNCTION app.record_evm_error(p_address text, p_chain text, p_error text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.tracked_addresses WHERE address = p_address) THEN
      RETURN;
    END IF;
    IF p_chain IS NULL THEN
      UPDATE public.tracked_addresses SET evm_error = left(p_error, 500), evm_error_at = now()
       WHERE address = p_address;
    ELSIF p_chain LIKE 'eip155:%' THEN
      INSERT INTO public.tracked_sync AS s (address, chain_id, last_error, updated_at)
      VALUES (p_address, left(p_chain, 80), left(p_error, 500), now())
      ON CONFLICT (address, chain_id) DO UPDATE SET last_error = EXCLUDED.last_error, updated_at = now();
    END IF;
  END
  $$;
--> statement-breakpoint
-- Today's list of a source, replacing its previous one. An empty list changes nothing.
-- Input: [{ scope, address, label, pnl_usd, roi, trades, rank }]. Returns the rows written.
CREATE FUNCTION app.replace_smart_money_list(p_source text, p_traders jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF jsonb_typeof(p_traders) <> 'array' OR jsonb_array_length(p_traders) = 0 THEN
      RETURN 0;
    END IF;
    DELETE FROM public.smart_money_lists WHERE source = p_source;
    INSERT INTO public.smart_money_lists (source, scope, address, label, pnl_usd, roi, trades, rank, listed_at)
    SELECT DISTINCT ON (x.scope, x.address) left(p_source, 64), x.scope, x.address, left(x.label, 100), x.pnl_usd,
           x.roi, x.trades, x.rank, now()
      FROM jsonb_to_recordset(p_traders) AS x(scope text, address text, label text, pnl_usd numeric, roi numeric,
                                              trades integer, rank integer)
     WHERE x.scope IN ('hyperliquid', 'evm') AND x.address ~ '^0x[0-9a-f]{40}$' AND x.pnl_usd IS NOT NULL
       AND x.rank IS NOT NULL
     ORDER BY x.scope, x.address, x.rank;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.save_tracked_chains(text, text[]) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.save_tracked_balances(text, jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.record_evm_moves(text, text, jsonb, text, boolean) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.record_evm_error(text, text, text) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.replace_smart_money_list(text, jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_tracker;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.save_tracked_chains(text, text[]), app.save_tracked_balances(text, jsonb),
  app.record_evm_moves(text, text, jsonb, text, boolean), app.record_evm_error(text, text, text),
  app.replace_smart_money_list(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.save_tracked_chains(text, text[]), app.save_tracked_balances(text, jsonb),
  app.record_evm_moves(text, text, jsonb, text, boolean), app.record_evm_error(text, text, text),
  app.replace_smart_money_list(text, jsonb) TO defigents_app;
