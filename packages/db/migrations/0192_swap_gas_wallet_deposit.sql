ALTER TABLE "deposit_swap_transactions" DROP CONSTRAINT "deposit_swap_transactions_purpose";--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" DROP CONSTRAINT "swap_ticket_signatures_purpose";--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "from_gas_wallet" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_purpose" CHECK ("deposit_swap_transactions"."purpose" IN ('fund', 'gas', 'approve', 'swap', 'deliver', 'fee', 'refund'));--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" ADD CONSTRAINT "swap_ticket_signatures_purpose" CHECK ("swap_ticket_signatures"."purpose" IN ('swap', 'approve', 'deliver', 'refund', 'fee', 'gas', 'fund'));--> statement-breakpoint
-- What the gas wallet swaps for itself is no gas paid back by anybody. CREATE OR REPLACE keeps owner and grants.
GRANT SELECT (from_gas_wallet) ON deposit_swap_runs TO defigents_operator;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.swap_kept_totals() RETURNS TABLE (asset text, swaps integer, gas numeric, fee numeric)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.sell_asset, count(*)::integer, sum(t.amount - least(r.fee_kept, t.amount)), sum(least(r.fee_kept, t.amount))
      FROM public.deposit_swap_transactions t
      JOIN public.deposit_swap_runs r ON r.swap_id = t.swap_id
      JOIN public.deposit_swaps s ON s.id = t.swap_id
     WHERE t.purpose = 'fee' AND t.status = 'confirmed' AND NOT r.from_gas_wallet AND app.invite_allowed()
     GROUP BY s.sell_asset
     ORDER BY count(*) DESC, s.sell_asset
  $$;
