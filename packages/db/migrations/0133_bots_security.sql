-- Agents 4-6 (ADR 0044): the bots.
--
-- bots, bot_state, bot_trades, bot_equity and bot_events are tenant data (forced RLS). The API
-- writes a bot when the user starts it and changes only its state (pause, stop); the engine (app
-- role, inside withTenant like the worker) runs it: it saves the bot's memory, adds the trades, the
-- hourly equity and the events, and pauses or stops a bot that cannot go on. Trades and events are
-- only added, never changed.
ALTER TABLE bots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bots_tenant ON bots FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON bots TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (status, reason, updated_at, stopped_at) ON bots TO defigents_app;
--> statement-breakpoint
ALTER TABLE bot_state ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bot_state FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bot_state_tenant ON bot_state FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON bot_state TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (state, updated_at) ON bot_state TO defigents_app;
--> statement-breakpoint
ALTER TABLE bot_trades ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bot_trades FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bot_trades_tenant ON bot_trades FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON bot_trades TO defigents_app;
--> statement-breakpoint
ALTER TABLE bot_equity ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bot_equity FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bot_equity_tenant ON bot_equity FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON bot_equity TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (equity) ON bot_equity TO defigents_app;
--> statement-breakpoint
ALTER TABLE bot_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bot_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bot_events_tenant ON bot_events FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON bot_events TO defigents_app;
