-- What the swaps through our addresses really cost, and what held them up (docs/piani/fase-swap-3.md, S-3f). For the
-- operator to read: neither the cost nor the notes decide anything.
ALTER TABLE deposit_swap_hitches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposit_swap_hitches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY deposit_swap_hitches_tenant ON deposit_swap_hitches FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON deposit_swap_hitches TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (message, times, last_at) ON deposit_swap_hitches TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (paid, paid_usd, amount_usd) ON deposit_swap_transactions TO defigents_app;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, status, paid, sent_at) ON deposit_swap_transactions TO defigents_scheduler;
--> statement-breakpoint
CREATE POLICY deposit_swap_transactions_scheduler ON deposit_swap_transactions FOR SELECT TO defigents_scheduler
  USING (true);
--> statement-breakpoint
-- The transactions of every workspace that are over and whose cost was not read yet: ids only. After a month the
-- networks' nodes may have forgotten them, and nobody asks any more.
CREATE FUNCTION app.own_swap_costs_due(p_limit integer) RETURNS TABLE (tenant_id uuid, transaction_id bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT t.tenant_id, t.id
      FROM public.deposit_swap_transactions t
     WHERE t.paid IS NULL AND t.status IN ('confirmed', 'failed') AND t.sent_at > now() - interval '30 days'
     ORDER BY t.id DESC
     LIMIT greatest(least(p_limit, 100), 0)
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.own_swap_costs_due(integer) OWNER TO defigents_scheduler;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_scheduler;
--> statement-breakpoint
GRANT SELECT (buy_asset, sell_amount, created_at) ON deposit_swaps TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (id, provider, hash, sent_at, ended_at, paid_usd, amount_usd) ON deposit_swap_transactions TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (swap_id, stage, seen_at) ON deposit_swap_progress TO defigents_operator;
--> statement-breakpoint
CREATE POLICY deposit_swap_progress_operator ON deposit_swap_progress FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
GRANT SELECT (swap_id, step, reason, message, times, first_at, last_at) ON deposit_swap_hitches TO defigents_operator;
--> statement-breakpoint
CREATE POLICY deposit_swap_hitches_operator ON deposit_swap_hitches FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
-- The last swaps through our addresses that had something to do, of every workspace, with each transaction and each
-- wait: no person, and no address but those the network shows. Nothing for anybody but the platform's own account.
CREATE FUNCTION app.own_swap_ledger(p_limit integer)
  RETURNS TABLE (swap_id uuid, created_at timestamptz, seen_at timestamptz, stage text, sell_asset text, buy_asset text,
                 sell_amount text, from_gas_wallet boolean, transactions jsonb, hitches jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.id, s.created_at, p.seen_at, p.stage, s.sell_asset, s.buy_asset, s.sell_amount::text, r.from_gas_wallet,
           coalesce(t.rows, '[]'::jsonb), coalesce(h.rows, '[]'::jsonb)
      FROM public.deposit_swap_runs r
      JOIN public.deposit_swaps s ON s.id = r.swap_id
      JOIN public.deposit_swap_progress p ON p.swap_id = r.swap_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
                 'purpose', x.purpose, 'provider', x.provider, 'status', x.status, 'hash', x.hash,
                 'sentAt', x.sent_at, 'endedAt', x.ended_at,
                 'paidUsd', x.paid_usd::text, 'amountUsd', x.amount_usd::text) ORDER BY x.id) AS rows
          FROM public.deposit_swap_transactions x WHERE x.swap_id = r.swap_id) t ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
                 'step', x.step, 'reason', x.reason, 'message', x.message, 'times', x.times,
                 'firstAt', x.first_at, 'lastAt', x.last_at) ORDER BY x.first_at) AS rows
          FROM public.deposit_swap_hitches x WHERE x.swap_id = r.swap_id) h ON true
     WHERE app.invite_allowed() AND (p.seen_at IS NOT NULL OR t.rows IS NOT NULL OR r.from_gas_wallet)
     ORDER BY s.created_at DESC
     LIMIT greatest(least(p_limit, 500), 0)
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.own_swap_ledger(integer) OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_operator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.own_swap_costs_due(integer), app.own_swap_ledger(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.own_swap_costs_due(integer), app.own_swap_ledger(integer) TO defigents_app;
