-- Fase 2 A6: the rewards waiting for the workspace wallets and the alerts the workspace dismissed.
-- Both are tenant tables with forced RLS: claimable_rewards written by the worker in the tenant's
-- context, airdrop_alert_dismissals by the API.
ALTER TABLE claimable_rewards ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE claimable_rewards FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY claimable_rewards_tenant ON claimable_rewards FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON claimable_rewards TO defigents_app;
--> statement-breakpoint
ALTER TABLE airdrop_alert_dismissals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE airdrop_alert_dismissals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY airdrop_alert_dismissals_tenant ON airdrop_alert_dismissals FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_alert_dismissals TO defigents_app;
