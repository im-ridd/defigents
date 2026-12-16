CREATE TABLE "liquidation_guards" (
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"alert_bps" integer DEFAULT 1000 NOT NULL,
	"reduce_bps" integer DEFAULT 500 NOT NULL,
	"reduce_percent" integer DEFAULT 25 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "liquidation_guards_alert" CHECK ("liquidation_guards"."alert_bps" BETWEEN 200 AND 5000),
	CONSTRAINT "liquidation_guards_reduce" CHECK ("liquidation_guards"."reduce_bps" >= 100 AND "liquidation_guards"."reduce_bps" < "liquidation_guards"."alert_bps"),
	CONSTRAINT "liquidation_guards_percent" CHECK ("liquidation_guards"."reduce_percent" BETWEEN 10 AND 100)
);
--> statement-breakpoint
CREATE TABLE "trade_flattens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"scope" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"closes" integer DEFAULT 0 NOT NULL,
	"positions" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "trade_flattens_network" CHECK ("trade_flattens"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "trade_flattens_scope" CHECK ("trade_flattens"."scope" IN ('wallet', 'all')),
	CONSTRAINT "trade_flattens_status" CHECK ("trade_flattens"."status" IN ('open', 'done', 'failed')),
	CONSTRAINT "trade_flattens_counts" CHECK ("trade_flattens"."closes" >= 0 AND "trade_flattens"."positions" >= 0)
);
--> statement-breakpoint
ALTER TABLE "trade_orders" ADD COLUMN "origin" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "liquidation_guards" ADD CONSTRAINT "liquidation_guards_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidation_guards" ADD CONSTRAINT "liquidation_guards_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_flattens" ADD CONSTRAINT "trade_flattens_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_flattens" ADD CONSTRAINT "trade_flattens_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "liquidation_guards_tenant_idx" ON "liquidation_guards" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "trade_flattens_wallet_idx" ON "trade_flattens" USING btree ("tenant_id","managed_wallet_id","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_flattens_open_idx" ON "trade_flattens" USING btree ("managed_wallet_id","venue","network") WHERE "trade_flattens"."status" = 'open';--> statement-breakpoint
CREATE INDEX "trade_orders_guard_idx" ON "trade_orders" USING btree ("managed_wallet_id","market","created_at") WHERE "trade_orders"."origin" = 'guard';--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_origin" CHECK ("trade_orders"."origin" IN ('user', 'flatten', 'guard'));