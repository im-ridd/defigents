ALTER TABLE "trade_orders" ADD COLUMN "managed_by" uuid;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD COLUMN "engine_state" jsonb;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD COLUMN "triggered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD COLUMN "answered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_managed_by_fk" FOREIGN KEY ("managed_by") REFERENCES "public"."trade_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_orders_managed_by_idx" ON "trade_orders" USING btree ("managed_by") WHERE "trade_orders"."managed_by" IS NOT NULL;