ALTER TABLE "swap_orders" DROP CONSTRAINT "swap_orders_status";--> statement-breakpoint
DROP INDEX "swap_orders_live_idx";--> statement-breakpoint
ALTER TABLE "swap_orders" ADD COLUMN "kind" text DEFAULT 'market' NOT NULL;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD COLUMN "trigger_price" numeric;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD COLUMN "worst_price" numeric;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD COLUMN "triggered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD COLUMN "triggered_price" numeric;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD COLUMN "missed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "swap_orders_live_idx" ON "swap_orders" USING btree ("tenant_id","managed_wallet_id") WHERE "swap_orders"."status" IN ('armed', 'pending', 'approving', 'sent');--> statement-breakpoint
ALTER TABLE "swap_orders" ADD CONSTRAINT "swap_orders_kind" CHECK ("swap_orders"."kind" IN ('market', 'limit-buy', 'limit-sell', 'stop-loss'));--> statement-breakpoint
ALTER TABLE "swap_orders" ADD CONSTRAINT "swap_orders_trigger" CHECK (CASE WHEN "swap_orders"."kind" = 'market' THEN "swap_orders"."trigger_price" IS NULL AND "swap_orders"."worst_price" IS NULL AND "swap_orders"."status" <> 'armed' ELSE COALESCE("swap_orders"."trigger_price" > 0 AND "swap_orders"."worst_price" > 0, false) END);--> statement-breakpoint
ALTER TABLE "swap_orders" ADD CONSTRAINT "swap_orders_status" CHECK ("swap_orders"."status" IN ('armed', 'pending', 'approving', 'sent', 'confirmed', 'failed', 'cancelled', 'expired'));