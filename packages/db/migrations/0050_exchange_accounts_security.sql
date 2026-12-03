-- Exchange accounts (ADR 0027): tenant table with forced RLS. The credentials are sealed for the
-- worker before they reach the database; the app role reads and writes only its workspace's rows.
ALTER TABLE exchange_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE exchange_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY exchange_accounts_tenant ON exchange_accounts FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON exchange_accounts TO defigents_app;
