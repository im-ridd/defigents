-- Smart money (ADR 0032). followed_wallets is a tenant table with forced RLS; what is read about the
-- followed addresses is GLOBAL (read once, whoever follows them): the app role only reads it, the
-- worker writes it through the definer functions below, owned by the NOLOGIN role defigents_tracker.
-- No function tells who follows an address.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_tracker') THEN
    CREATE ROLE defigents_tracker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT defigents_tracker TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_tracker;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Followed wallets: the workspace's own list. The address never changes once followed.
-- ---------------------------------------------------------------------------
ALTER TABLE followed_wallets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE followed_wallets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY followed_wallets_tenant ON followed_wallets FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON followed_wallets TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (label, note) ON followed_wallets TO defigents_app;
--> statement-breakpoint
-- The tracker sees which addresses are followed, never by whom.
GRANT SELECT (address) ON followed_wallets TO defigents_tracker;
--> statement-breakpoint
CREATE POLICY followed_wallets_tracker ON followed_wallets FOR SELECT TO defigents_tracker USING (true);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Global tables: read-only for the app role. tracked_events is a hypertable, monthly chunks.
-- ---------------------------------------------------------------------------
SELECT create_hypertable('tracked_events', by_range('ts', INTERVAL '30 days'));
--> statement-breakpoint
ALTER TABLE tracked_events SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'address',
  timescaledb.compress_orderby = 'ts DESC'
);
--> statement-breakpoint
ALTER TABLE tracked_events ADD CONSTRAINT tracked_events_kind
  CHECK (kind IN ('open', 'increase', 'reduce', 'close', 'flip', 'swap', 'send', 'receive'));
--> statement-breakpoint
ALTER TABLE tracked_events ADD CONSTRAINT tracked_events_side CHECK (side IN ('long', 'short'));
--> statement-breakpoint
ALTER TABLE trader_candidates ADD CONSTRAINT trader_candidates_direction
  CHECK (direction IN ('long', 'short', 'neutral', 'flat'));
--> statement-breakpoint
ALTER TABLE trader_candidates ADD CONSTRAINT trader_candidates_style
  CHECK (style IN ('holder', 'swing', 'day-trader', 'scalper', 'market-maker', 'bot', 'inactive'));
--> statement-breakpoint
GRANT SELECT ON tracked_addresses, tracked_perp_positions, tracked_events, trader_candidates TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON tracked_addresses, tracked_perp_positions, tracked_events, trader_candidates
  TO defigents_tracker;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Definer functions (owned by defigents_tracker, see the end of the file).
-- ---------------------------------------------------------------------------
-- Starts tracking an address (nothing if it already is). Called when a workspace follows it.
CREATE FUNCTION app.track_address(p_address text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    INSERT INTO public.tracked_addresses (address) VALUES (p_address) ON CONFLICT (address) DO NOTHING
  $$;
--> statement-breakpoint
-- The addresses at least one workspace follows: the only ones the worker reads.
CREATE FUNCTION app.tracked_followed() RETURNS TABLE (address text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT f.address FROM public.followed_wallets f ORDER BY f.address
  $$;
--> statement-breakpoint
-- The Hyperliquid account as read now: its value and its open positions, which replace the old ones.
-- Input: [{ asset, side, size, entry_price, value, unrealized_pnl, leverage, liquidation_price }].
CREATE FUNCTION app.save_perp_account(p_address text, p_account_value numeric, p_positions jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    UPDATE public.tracked_addresses
       SET perp_account_value = p_account_value, positions_at = now(), perp_error = NULL, perp_error_at = NULL
     WHERE address = p_address;
    IF NOT FOUND THEN
      RETURN 0;
    END IF;
    DELETE FROM public.tracked_perp_positions WHERE address = p_address;
    INSERT INTO public.tracked_perp_positions (address, asset, side, size, entry_price, value, unrealized_pnl, leverage,
                                               liquidation_price, updated_at)
    SELECT DISTINCT ON (x.asset) p_address, left(x.asset, 200), x.side, x.size, x.entry_price, x.value,
           x.unrealized_pnl, x.leverage, x.liquidation_price, now()
      FROM jsonb_to_recordset(p_positions) AS x(asset text, side text, size numeric, entry_price numeric, value numeric,
                                                unrealized_pnl numeric, leverage numeric, liquidation_price numeric)
     WHERE x.asset LIKE 'venue:hyperliquid/perp:%' AND x.side IN ('long', 'short') AND x.size > 0
       AND x.value IS NOT NULL AND x.unrealized_pnl IS NOT NULL
     ORDER BY x.asset;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- New Hyperliquid moves and where to read the fills from next time, together.
-- Input: [{ ts, ref, kind, asset, side, quantity, price, value_usd, position_after, realized_pnl, fee, hash }].
-- A move already stored is kept; returns the moves written.
CREATE FUNCTION app.record_perp_moves(p_address text, p_events jsonb, p_cursor timestamptz) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    UPDATE public.tracked_addresses
       SET fills_cursor = greatest(fills_cursor, p_cursor), fills_at = now(), perp_error = NULL, perp_error_at = NULL
     WHERE address = p_address;
    IF NOT FOUND THEN
      RETURN 0;
    END IF;
    INSERT INTO public.tracked_events (ts, address, source, ref, kind, asset, side, quantity, price, value_usd,
                                       position_after, realized_pnl, fee, hash)
    SELECT x.ts, p_address, 'venue:hyperliquid', left(x.ref, 200), x.kind, left(x.asset, 200), x.side, x.quantity,
           x.price, x.value_usd, x.position_after, x.realized_pnl, x.fee, left(x.hash, 100)
      FROM jsonb_to_recordset(p_events) AS x(ts timestamptz, ref text, kind text, asset text, side text,
                                             quantity numeric, price numeric, value_usd numeric,
                                             position_after numeric, realized_pnl numeric, fee numeric, hash text)
     WHERE x.ts IS NOT NULL AND x.ref IS NOT NULL AND x.kind IN ('open', 'increase', 'reduce', 'close', 'flip')
       AND x.asset LIKE 'venue:hyperliquid/perp:%' AND x.side IN ('long', 'short') AND x.quantity > 0
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- The account curves ({ window: [[ms, accountValue, pnl], ...] }) and the PnL of the last 7 and 30 days.
CREATE FUNCTION app.save_perp_curves(p_address text, p_curves jsonb, p_pnl_week numeric, p_pnl_month numeric)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.tracked_addresses
       SET perp_curves = p_curves, perp_pnl_week = p_pnl_week, perp_pnl_month = p_pnl_month, curves_at = now()
     WHERE address = p_address AND jsonb_typeof(p_curves) = 'object' AND octet_length(p_curves::text) <= 2000000
  $$;
--> statement-breakpoint
-- The last reading of Hyperliquid that failed (cleared by the next one that works).
CREATE FUNCTION app.record_tracker_error(p_address text, p_error text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.tracked_addresses SET perp_error = left(p_error, 500), perp_error_at = now() WHERE address = p_address
  $$;
--> statement-breakpoint
-- Today's candidates from the leaderboard: new ones added, the others' numbers updated (their analysis
-- kept), those no longer listed removed. An empty list changes nothing. Returns the candidates written.
CREATE FUNCTION app.replace_trader_candidates(p_candidates jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF jsonb_typeof(p_candidates) <> 'array' OR jsonb_array_length(p_candidates) = 0 THEN
      RETURN 0;
    END IF;
    WITH input AS (
      SELECT DISTINCT ON (x.address) x.*
        FROM jsonb_to_recordset(p_candidates) AS x(address text, display_name text, account_value numeric,
                                                   pnl_day numeric, roi_day numeric, pnl_week numeric,
                                                   roi_week numeric, pnl_month numeric, roi_month numeric,
                                                   volume_month numeric, pnl_all_time numeric,
                                                   roi_all_time numeric, volume_all_time numeric,
                                                   analysis_rank integer)
       WHERE x.address ~ '^0x[0-9a-f]{40}$' AND x.account_value IS NOT NULL AND x.pnl_day IS NOT NULL
         AND x.roi_day IS NOT NULL AND x.pnl_week IS NOT NULL AND x.roi_week IS NOT NULL AND x.pnl_month IS NOT NULL
         AND x.roi_month IS NOT NULL AND x.volume_month IS NOT NULL AND x.pnl_all_time IS NOT NULL
         AND x.roi_all_time IS NOT NULL AND x.volume_all_time IS NOT NULL
       ORDER BY x.address
    ), gone AS (
      DELETE FROM public.trader_candidates c WHERE NOT EXISTS (SELECT 1 FROM input i WHERE i.address = c.address)
    )
    INSERT INTO public.trader_candidates AS c (address, display_name, account_value, pnl_day, roi_day, pnl_week,
                                               roi_week, pnl_month, roi_month, volume_month, pnl_all_time,
                                               roi_all_time, volume_all_time, analysis_rank, listed_at)
    SELECT i.address, left(i.display_name, 100), i.account_value, i.pnl_day, i.roi_day, i.pnl_week, i.roi_week,
           i.pnl_month, i.roi_month, i.volume_month, i.pnl_all_time, i.roi_all_time, i.volume_all_time,
           i.analysis_rank, now()
      FROM input i
    ON CONFLICT (address) DO UPDATE SET
      display_name = EXCLUDED.display_name, account_value = EXCLUDED.account_value, pnl_day = EXCLUDED.pnl_day,
      roi_day = EXCLUDED.roi_day, pnl_week = EXCLUDED.pnl_week, roi_week = EXCLUDED.roi_week,
      pnl_month = EXCLUDED.pnl_month, roi_month = EXCLUDED.roi_month, volume_month = EXCLUDED.volume_month,
      pnl_all_time = EXCLUDED.pnl_all_time, roi_all_time = EXCLUDED.roi_all_time,
      volume_all_time = EXCLUDED.volume_all_time, analysis_rank = EXCLUDED.analysis_rank, listed_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- The analysis of a candidate. Input: { positive_fortnights, fortnights, return_30d, return_90d, max_drawdown,
-- direction, leverage, open_positions, style, fills_per_day, median_hold_hours, maker_share }.
CREATE FUNCTION app.save_candidate_analysis(p_address text, p_analysis jsonb) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.trader_candidates c
       SET analyzed_at = now(), analysis_error = NULL, positive_fortnights = a.positive_fortnights,
           fortnights = a.fortnights, return_30d = a.return_30d, return_90d = a.return_90d,
           max_drawdown = a.max_drawdown, direction = a.direction, leverage = a.leverage,
           open_positions = a.open_positions, style = a.style, fills_per_day = a.fills_per_day,
           median_hold_hours = a.median_hold_hours, maker_share = a.maker_share
      FROM jsonb_populate_record(NULL::public.trader_candidates, p_analysis) AS a
     WHERE c.address = p_address
  $$;
--> statement-breakpoint
-- An analysis that failed: tried again at the next round (the previous analysis is kept).
CREATE FUNCTION app.record_candidate_error(p_address text, p_error text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.trader_candidates SET analyzed_at = now(), analysis_error = left(p_error, 500)
     WHERE address = p_address
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.track_address(text) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.tracked_followed() OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.save_perp_account(text, numeric, jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.record_perp_moves(text, jsonb, timestamptz) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.save_perp_curves(text, jsonb, numeric, numeric) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.record_tracker_error(text, text) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.replace_trader_candidates(jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.save_candidate_analysis(text, jsonb) OWNER TO defigents_tracker;
--> statement-breakpoint
ALTER FUNCTION app.record_candidate_error(text, text) OWNER TO defigents_tracker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_tracker;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.track_address(text), app.tracked_followed(),
  app.save_perp_account(text, numeric, jsonb), app.record_perp_moves(text, jsonb, timestamptz),
  app.save_perp_curves(text, jsonb, numeric, numeric), app.record_tracker_error(text, text),
  app.replace_trader_candidates(jsonb), app.save_candidate_analysis(text, jsonb),
  app.record_candidate_error(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.track_address(text), app.tracked_followed(),
  app.save_perp_account(text, numeric, jsonb), app.record_perp_moves(text, jsonb, timestamptz),
  app.save_perp_curves(text, jsonb, numeric, numeric), app.record_tracker_error(text, text),
  app.replace_trader_candidates(jsonb), app.save_candidate_analysis(text, jsonb),
  app.record_candidate_error(text, text) TO defigents_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Triggers on followed_wallets (they run as the caller, the app role).
-- ---------------------------------------------------------------------------
-- At most 30 followed wallets per workspace (ADR 0032), checked one insert at a time per workspace.
CREATE FUNCTION app.followed_wallets_limit() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('followed_wallets:' || NEW.tenant_id::text, 0));
    IF (SELECT count(*) FROM public.followed_wallets f WHERE f.tenant_id = NEW.tenant_id) >= 30 THEN
      RAISE EXCEPTION 'too many followed wallets' USING ERRCODE = 'program_limit_exceeded';
    END IF;
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER followed_wallets_limit BEFORE INSERT ON followed_wallets
  FOR EACH ROW EXECUTE FUNCTION app.followed_wallets_limit();
--> statement-breakpoint
-- A followed address is tracked from the moment it is followed.
CREATE FUNCTION app.followed_wallets_track() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    PERFORM app.track_address(NEW.address);
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER followed_wallets_track AFTER INSERT ON followed_wallets
  FOR EACH ROW EXECUTE FUNCTION app.followed_wallets_track();
