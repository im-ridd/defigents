-- Swap S-2b (ADR 0056): the swaps opened with a deposit address, tenant data (forced RLS).
--
-- The app role reads and adds rows, and never changes or removes one: whoever could change a deposit address
-- would steal the deposit. A row goes away with its workspace.
ALTER TABLE deposit_swaps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposit_swaps FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY deposit_swaps_tenant ON deposit_swaps FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON deposit_swaps TO defigents_app;
