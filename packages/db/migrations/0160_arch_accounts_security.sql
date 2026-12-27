-- Agents 9-6a (ADR 0060): the managed wallets enabled on Arch, tenant data (forced RLS).
--
-- The app role reads and adds rows, and never changes or removes one: the deposit addresses come from
-- Arch's server, so the first ones are kept, and others that come later stop the deposits. A row goes
-- away with its wallet.
ALTER TABLE arch_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE arch_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY arch_accounts_tenant ON arch_accounts FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON arch_accounts TO defigents_app;
