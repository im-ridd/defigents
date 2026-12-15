-- Agents 3-6a (ADR 0042): the engine's tables.
--
-- trade_orders, trade_fills, trade_positions, trade_funding and trade_events are tenant data (forced
-- RLS). The API writes an order with the passkey; the engine (app role, inside withTenant like the
-- worker) moves it through its life: once written, what the order asks for never changes, only its
-- state columns do. Fills, funding and events are only added, never changed.
--
-- engine_leases is global (wallet ids are unique): which engine serves which managed wallet. Only the
-- scheduler role writes it, through app.engine_claim and app.engine_release, so two engines never
-- work on the same wallet. The scheduler reads of managed_wallets only what tells a wallet that can
-- trade (active, with an EVM address) and returns ids only.
ALTER TABLE trade_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_orders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_orders_tenant ON trade_orders FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_orders TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (status, filled, venue_order_id, reason, send_by, submitted_at, cancel_requested_at, updated_at)
  ON trade_orders TO defigents_app;
--> statement-breakpoint
ALTER TABLE trade_fills ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_fills FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_fills_tenant ON trade_fills FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_fills TO defigents_app;
--> statement-breakpoint
ALTER TABLE trade_positions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_positions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_positions_tenant ON trade_positions FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON trade_positions TO defigents_app;
--> statement-breakpoint
ALTER TABLE trade_funding ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_funding FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_funding_tenant ON trade_funding FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_funding TO defigents_app;
--> statement-breakpoint
ALTER TABLE trade_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_events_tenant ON trade_events FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_events TO defigents_app;
--> statement-breakpoint
REVOKE ALL ON engine_leases FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON engine_leases TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON engine_leases TO defigents_scheduler;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, state, evm_address) ON managed_wallets TO defigents_scheduler;
--> statement-breakpoint
CREATE POLICY managed_wallets_scheduler ON managed_wallets FOR SELECT TO defigents_scheduler USING (true);
--> statement-breakpoint
CREATE FUNCTION app.engine_claim(p_holder text, p_ttl_seconds integer)
  RETURNS TABLE (tenant_id uuid, wallet_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  #variable_conflict use_column
  BEGIN
    IF p_holder IS NULL OR length(p_holder) NOT BETWEEN 1 AND 100 OR p_ttl_seconds IS NULL
       OR p_ttl_seconds NOT BETWEEN 5 AND 600 THEN
      RAISE EXCEPTION 'invalid lease request' USING ERRCODE = '22023';
    END IF;
    -- Wallets gone, or no longer able to trade, free their lease.
    DELETE FROM public.engine_leases l
     WHERE NOT EXISTS (SELECT 1 FROM public.managed_wallets w
                        WHERE w.id = l.managed_wallet_id AND w.state = 'active' AND w.evm_address IS NOT NULL);
    -- Free wallets and expired leases are taken; a lease of another engine still running is not.
    INSERT INTO public.engine_leases AS l (managed_wallet_id, holder, claimed_at, expires_at)
      SELECT w.id, p_holder, now(), now() + make_interval(secs => p_ttl_seconds)
        FROM public.managed_wallets w
       WHERE w.state = 'active' AND w.evm_address IS NOT NULL
    ON CONFLICT (managed_wallet_id) DO UPDATE
      SET holder = EXCLUDED.holder,
          claimed_at = CASE WHEN l.holder = EXCLUDED.holder THEN l.claimed_at ELSE now() END,
          expires_at = EXCLUDED.expires_at
      WHERE l.holder = EXCLUDED.holder OR l.expires_at < now();
    RETURN QUERY
      SELECT w.tenant_id, w.id
        FROM public.engine_leases l
        JOIN public.managed_wallets w ON w.id = l.managed_wallet_id
       WHERE l.holder = p_holder AND l.expires_at > now()
       ORDER BY w.id;
  END
  $$;
--> statement-breakpoint
CREATE FUNCTION app.engine_release(p_holder text)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH gone AS (DELETE FROM public.engine_leases WHERE holder = p_holder RETURNING 1)
    SELECT count(*)::integer FROM gone
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.engine_claim(text, integer) OWNER TO defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.engine_release(text) OWNER TO defigents_scheduler;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_scheduler;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.engine_claim(text, integer), app.engine_release(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.engine_claim(text, integer), app.engine_release(text) TO defigents_app;
