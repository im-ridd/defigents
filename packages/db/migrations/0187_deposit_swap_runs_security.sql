-- Swap S-3c (ADR 0063). How a swap through an address of ours is carried on: tenant data (forced RLS).
--
-- The app role moves a run on and writes down each transaction before it is sent; it can change neither when the swap
-- ends nor what was signed, and removes nothing. Neither table decides where the money goes: the signer's ticket does.
ALTER TABLE deposit_swap_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposit_swap_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY deposit_swap_runs_tenant ON deposit_swap_runs FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON deposit_swap_runs TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (missed_at, ignored, next_step_at) ON deposit_swap_runs TO defigents_app;
--> statement-breakpoint
ALTER TABLE deposit_swap_transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposit_swap_transactions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY deposit_swap_transactions_tenant ON deposit_swap_transactions FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON deposit_swap_transactions TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (status, ended_at) ON deposit_swap_transactions TO defigents_app;
--> statement-breakpoint
-- The engine carries on the swaps of every workspace: it finds them through this function, which gives ids only and
-- puts each out of reach of a second engine for a while. The rest is read and written inside each workspace.
GRANT SELECT (swap_id, tenant_id, next_step_at), UPDATE (next_step_at) ON deposit_swap_runs TO defigents_scheduler;
--> statement-breakpoint
CREATE POLICY deposit_swap_runs_scheduler ON deposit_swap_runs FOR SELECT TO defigents_scheduler USING (true);
--> statement-breakpoint
CREATE POLICY deposit_swap_runs_scheduler_claim ON deposit_swap_runs FOR UPDATE TO defigents_scheduler
  USING (true)
  WITH CHECK (true);
--> statement-breakpoint
CREATE FUNCTION app.claim_own_swaps(p_limit integer, p_lease_seconds integer)
  RETURNS TABLE (tenant_id uuid, swap_id uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH due AS (
      SELECT r.swap_id FROM public.deposit_swap_runs r
       WHERE r.next_step_at <= now()
       ORDER BY r.next_step_at
       LIMIT greatest(least(p_limit, 100), 0)
       FOR UPDATE SKIP LOCKED
    )
    UPDATE public.deposit_swap_runs r
       SET next_step_at = now() + make_interval(secs => greatest(least(p_lease_seconds, 3600), 10))
      FROM due
     WHERE r.swap_id = due.swap_id
    RETURNING r.tenant_id, r.swap_id
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.claim_own_swaps(integer, integer) OWNER TO defigents_scheduler;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_scheduler;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.claim_own_swaps(integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.claim_own_swaps(integer, integer) TO defigents_app;
