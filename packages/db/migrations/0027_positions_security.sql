-- Positions (Fase 3): tenant table with forced RLS, like wallet_chains (0006). The worker replaces
-- them under withTenant at each snapshot; the API reads them under withTenant.
ALTER TABLE positions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE positions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY positions_tenant ON positions FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON positions TO defigents_app;
