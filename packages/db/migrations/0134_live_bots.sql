ALTER TABLE "bot_events" DROP CONSTRAINT "bot_events_kind";--> statement-breakpoint
ALTER TABLE "trade_orders" DROP CONSTRAINT "trade_orders_origin";--> statement-breakpoint
ALTER TABLE "bots" ADD COLUMN "close_on_stop" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD COLUMN "bot_id" uuid;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD COLUMN "bot_id" uuid;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD CONSTRAINT "trade_mandates_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_mandates_bot_idx" ON "trade_mandates" USING btree ("bot_id","created_at") WHERE "trade_mandates"."bot_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "trade_orders_bot_idx" ON "trade_orders" USING btree ("bot_id","created_at") WHERE "trade_orders"."bot_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "bot_events" ADD CONSTRAINT "bot_events_kind" CHECK ("bot_events"."kind" IN ('started', 'stopped', 'paused', 'resumed', 'renewed', 'placed', 'opened', 'closed', 'blocked', 'refused', 'unfilled', 'missed', 'error'));--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_bot" CHECK ("trade_orders"."bot_id" IS NULL OR "trade_orders"."origin" = 'bot');--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_origin" CHECK ("trade_orders"."origin" IN ('user', 'flatten', 'guard', 'bot'));