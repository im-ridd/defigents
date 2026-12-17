-- Agents 3-10f: what a managed wallet's venue account was worth, hour by hour.
--
-- venue_account_values is tenant data (forced RLS). The worker (app role, inside withTenant) adds a
-- row at each snapshot of the wallet, and the venue's own history at the first one; the API reads
-- them for the wallet's value and its chart. A reading of the same hour replaces the earlier one.
ALTER TABLE venue_account_values ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_account_values FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_account_values_tenant ON venue_account_values FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON venue_account_values TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (value) ON venue_account_values TO defigents_app;
