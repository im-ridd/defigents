-- Agents 2-3 (ADR 0039): what managed wallets did, for the Log tab.
--
-- agent_operations is tenant data (forced RLS). The app role (the API, and the worker following a
-- transaction on-chain) records operations and moves them through their states; it never deletes
-- them, nor changes what was asked (wallet, chain, asset, destination) or who asked it.
ALTER TABLE agent_operations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_operations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY agent_operations_tenant ON agent_operations FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON agent_operations TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (amount, fee, status, tx_hash, error, sent_at, finished_at, updated_at) ON agent_operations TO defigents_app;
