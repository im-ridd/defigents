-- Agents 3-4 (ADR 0042): mandates and the signer's own trading tables.
--
-- trade_mandates is tenant data (forced RLS). The app role creates mandates (an API action with the
-- passkey) and may only revoke them afterwards: their limits never change once written. The signer
-- reads them for every workspace, column by column, before signing an order that opens risk.
--
-- venue_keys (sealed trading keys), venue_nonces (nonces per signing address) and venue_signatures
-- (what was signed: mandate use and the platform's caps) belong to the signer role only, like
-- managed_keys: the app role has no privilege at all, so a compromised API or engine can neither
-- read a trading key nor reset what a mandate has used.
ALTER TABLE trade_mandates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_mandates FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_mandates_tenant ON trade_mandates FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_mandates TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (revoked_at) ON trade_mandates TO defigents_app;
--> statement-breakpoint
CREATE POLICY trade_mandates_signer ON trade_mandates FOR SELECT TO defigents_signer USING (true);
--> statement-breakpoint
GRANT SELECT (
  id, tenant_id, managed_wallet_id, kind, venue, network, markets, sides, max_order_notional,
  max_total_notional, max_leverage, cross_margin, reduce_only, expires_at, revoked_at
) ON trade_mandates TO defigents_signer;
--> statement-breakpoint
ALTER TABLE venue_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_keys_signer ON venue_keys FOR ALL TO defigents_signer USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE venue_nonces ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_nonces FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_nonces_signer ON venue_nonces FOR ALL TO defigents_signer USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE venue_signatures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_signatures FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_signatures_signer ON venue_signatures FOR ALL TO defigents_signer USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON venue_keys, venue_nonces, venue_signatures FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON venue_keys TO defigents_signer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON venue_nonces TO defigents_signer;
--> statement-breakpoint
GRANT SELECT, INSERT ON venue_signatures TO defigents_signer;
