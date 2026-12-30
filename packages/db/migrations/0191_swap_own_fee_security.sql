-- Swap S-3e-2 (docs/piani/fase-swap-3.md). Where what stays with us arrives, and how much it was. Only the platform's own
-- account chooses the addresses (ADR 0031); the app role reads them to open a swap.
GRANT SELECT ON swap_fee_wallets TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_fee_wallets TO defigents_operator;
--> statement-breakpoint
CREATE FUNCTION app.choose_swap_fee_wallet(p_family text, p_address text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_fee_wallets (family, address) VALUES (p_family, p_address);
    RETURN true;
  END
  $$;
--> statement-breakpoint
-- What reached those addresses, coin by coin: figures alone, of every workspace, and nothing for anybody else.
GRANT SELECT (id, sell_asset) ON deposit_swaps TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (swap_id, fee_kept) ON deposit_swap_runs TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (swap_id, purpose, status, amount) ON deposit_swap_transactions TO defigents_operator;
--> statement-breakpoint
CREATE POLICY deposit_swaps_operator ON deposit_swaps FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY deposit_swap_runs_operator ON deposit_swap_runs FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY deposit_swap_transactions_operator ON deposit_swap_transactions FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE FUNCTION app.swap_kept_totals() RETURNS TABLE (asset text, swaps integer, gas numeric, fee numeric)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.sell_asset, count(*)::integer, sum(t.amount - least(r.fee_kept, t.amount)), sum(least(r.fee_kept, t.amount))
      FROM public.deposit_swap_transactions t
      JOIN public.deposit_swap_runs r ON r.swap_id = t.swap_id
      JOIN public.deposit_swaps s ON s.id = t.swap_id
     WHERE t.purpose = 'fee' AND t.status = 'confirmed' AND app.invite_allowed()
     GROUP BY s.sell_asset
     ORDER BY count(*) DESC, s.sell_asset
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.choose_swap_fee_wallet(text, text) OWNER TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.swap_kept_totals() OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_operator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.choose_swap_fee_wallet(text, text), app.swap_kept_totals() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.choose_swap_fee_wallet(text, text), app.swap_kept_totals() TO defigents_app;
