-- Agents 3-7b (ADR 0042): emergencies.
--
-- trade_flattens: the API writes a request to flatten a managed wallet (no passkey: it only reduces
-- risk); the engine (app role, inside withTenant) carries it out and writes how it ended. What was
-- asked never changes: only the outcome columns do.
--
-- liquidation_guards: the guard's thresholds per wallet, written by the API, read by the engine.
--
-- trade_orders.origin is set when the order is inserted and never changes.
ALTER TABLE trade_flattens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_flattens FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_flattens_tenant ON trade_flattens FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_flattens TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (status, closes, positions, reason, finished_at) ON trade_flattens TO defigents_app;
--> statement-breakpoint
ALTER TABLE liquidation_guards ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE liquidation_guards FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY liquidation_guards_tenant ON liquidation_guards FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON liquidation_guards TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (enabled, alert_bps, reduce_bps, reduce_percent, updated_by, updated_at) ON liquidation_guards
  TO defigents_app;
