-- Agents 3-8b (ADR 0042): swaps of managed wallets.
--
-- swap_orders is tenant data (forced RLS). The API writes a swap with its one-time mandate (an action
-- with the passkey) and may ask to cancel it; the engine (app role, inside withTenant) moves it
-- through its life. What was asked (assets, amounts, worst price, expiry) never changes once written:
-- only the columns of its progress do.
ALTER TABLE swap_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_orders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_orders_tenant ON swap_orders FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_orders TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (
  status, provider, router, route_min_buy, fee, approve_tx_hash, approve_sent_at, tx_hash, sent_at, reason,
  cancel_requested_at, updated_at, finished_at
) ON swap_orders TO defigents_app;
