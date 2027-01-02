-- Swap S-6a (docs/piani/fase-swap-6.md): our fee goes straight to the operator's wallet, and the gas we put forward
-- back to the gas wallet, each in a transaction of its own. Both functions as they were, telling the two apart; nothing
-- for anybody but the platform's own account.
GRANT SELECT (fee_to) ON deposit_swap_runs TO defigents_operator;
--> statement-breakpoint
DROP FUNCTION app.swap_kept_totals();
--> statement-breakpoint
CREATE FUNCTION app.swap_kept_totals()
  RETURNS TABLE (asset text, swaps integer, gas numeric, fee numeric, sent numeric)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.sell_asset, count(DISTINCT t.swap_id)::integer,
           sum(CASE WHEN t.purpose = 'repay' THEN t.amount
                    WHEN r.fee_to IS NULL THEN t.amount - least(r.fee_kept, t.amount)
                    ELSE 0 END),
           sum(CASE WHEN t.purpose = 'fee' AND r.fee_to IS NULL THEN least(r.fee_kept, t.amount) ELSE 0 END),
           sum(CASE WHEN t.purpose = 'fee' AND r.fee_to IS NOT NULL THEN t.amount ELSE 0 END)
      FROM public.deposit_swap_transactions t
      JOIN public.deposit_swap_runs r ON r.swap_id = t.swap_id
      JOIN public.deposit_swaps s ON s.id = t.swap_id
     WHERE t.purpose IN ('fee', 'repay') AND t.status = 'confirmed' AND NOT r.from_gas_wallet AND app.invite_allowed()
     GROUP BY s.sell_asset
     ORDER BY count(DISTINCT t.swap_id) DESC, s.sell_asset
  $$;
--> statement-breakpoint
DROP FUNCTION app.own_swap_ledger(integer);
--> statement-breakpoint
CREATE FUNCTION app.own_swap_ledger(p_limit integer)
  RETURNS TABLE (swap_id uuid, created_at timestamptz, seen_at timestamptz, stage text, sell_asset text, buy_asset text,
                 sell_amount text, from_gas_wallet boolean, gas_kept text, fee_kept text, fee_apart boolean,
                 transactions jsonb, hitches jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.id, s.created_at, p.seen_at, p.stage, s.sell_asset, s.buy_asset, s.sell_amount::text, r.from_gas_wallet,
           r.gas_kept::text, r.fee_kept::text, r.fee_to IS NOT NULL, coalesce(t.rows, '[]'::jsonb),
           coalesce(h.rows, '[]'::jsonb)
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
ALTER FUNCTION app.swap_kept_totals() OWNER TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.own_swap_ledger(integer) OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_operator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.swap_kept_totals(), app.own_swap_ledger(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.swap_kept_totals(), app.own_swap_ledger(integer) TO defigents_app;
