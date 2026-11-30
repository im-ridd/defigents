-- Transaction history (Fase 4, ADR 0017): tenant tables with forced RLS, like wallet_chains (0006).
-- The worker writes them under withTenant; the API reads them under withTenant.
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallet_transactions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallet_movements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallet_movements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE history_sync ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE history_sync FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY wallet_transactions_tenant ON wallet_transactions FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
CREATE POLICY wallet_movements_tenant ON wallet_movements FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
CREATE POLICY history_sync_tenant ON history_sync FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON wallet_transactions, wallet_movements TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON history_sync TO defigents_app;
