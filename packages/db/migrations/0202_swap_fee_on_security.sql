-- Swap S-3j (ADR 0063): our fee is charged, to the platform's own account alone, which is the only one that opens
-- swaps. Where the services send it: a GLOBAL table, read by the app role. Only that account adds a choice, and none
-- is ever changed. False for anybody else.
GRANT SELECT ON swap_fee_accounts TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_fee_accounts TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (gas_kept) ON deposit_swap_runs TO defigents_operator;
--> statement-breakpoint
CREATE FUNCTION app.choose_swap_fee_account(p_address text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_fee_accounts (address) VALUES (p_address);
    RETURN true;
  END
  $$;
--> statement-breakpoint
-- As it was, with what was agreed to come to us: the gas put forward and our fee, which leave together.
DROP FUNCTION app.own_swap_ledger(integer);
--> statement-breakpoint
CREATE FUNCTION app.own_swap_ledger(p_limit integer)
  RETURNS TABLE (swap_id uuid, created_at timestamptz, seen_at timestamptz, stage text, sell_asset text, buy_asset text,
                 sell_amount text, from_gas_wallet boolean, gas_kept text, fee_kept text, transactions jsonb,
                 hitches jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.id, s.created_at, p.seen_at, p.stage, s.sell_asset, s.buy_asset, s.sell_amount::text, r.from_gas_wallet,
           r.gas_kept::text, r.fee_kept::text, coalesce(t.rows, '[]'::jsonb), coalesce(h.rows, '[]'::jsonb)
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
ALTER FUNCTION app.choose_swap_fee_account(text) OWNER TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.own_swap_ledger(integer) OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_operator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.choose_swap_fee_account(text), app.own_swap_ledger(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.choose_swap_fee_account(text), app.own_swap_ledger(integer) TO defigents_app;
