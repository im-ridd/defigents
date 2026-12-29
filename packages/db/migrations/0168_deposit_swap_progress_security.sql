-- Swap S-2c (ADR 0056). Where each swap stands: tenant data (forced RLS). The app role moves it on, and can
-- neither remove it nor give it to another swap.
ALTER TABLE deposit_swap_progress ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposit_swap_progress FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY deposit_swap_progress_tenant ON deposit_swap_progress FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON deposit_swap_progress TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (stage, received, refunded, delivered, deposit_tx, payout_tx, refund_tx, trouble, seen_at, changed_at,
              read_at, next_look_at) ON deposit_swap_progress TO defigents_app;
--> statement-breakpoint
-- The worker follows the swaps of every workspace: it finds which ones to ask about through this function, which
-- gives ids only, and reads and writes each inside its own workspace.
GRANT SELECT (swap_id, tenant_id, next_look_at) ON deposit_swap_progress TO defigents_scheduler;
--> statement-breakpoint
CREATE POLICY deposit_swap_progress_scheduler ON deposit_swap_progress FOR SELECT TO defigents_scheduler USING (true);
--> statement-breakpoint
CREATE FUNCTION app.deposit_swaps_due(p_limit integer) RETURNS TABLE (tenant_id uuid, swap_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT p.tenant_id, p.swap_id FROM public.deposit_swap_progress p
     WHERE p.next_look_at <= now()
     ORDER BY p.next_look_at
     LIMIT greatest(least(p_limit, 100), 0)
  $$;
--> statement-breakpoint
-- What we keep of a swap: a GLOBAL table, read by the app role. Only the platform's own account (ADR 0031) adds
-- a choice, and none is ever changed. False for anybody else.
GRANT SELECT ON swap_fee_choices TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_fee_choices TO defigents_operator;
--> statement-breakpoint
CREATE FUNCTION app.choose_swap_fee(p_keep_bps integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_fee_choices (keep_bps) VALUES (p_keep_bps);
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_scheduler, defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.deposit_swaps_due(integer) OWNER TO defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.choose_swap_fee(integer) OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_scheduler, defigents_operator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.deposit_swaps_due(integer), app.choose_swap_fee(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.deposit_swaps_due(integer), app.choose_swap_fee(integer) TO defigents_app;
