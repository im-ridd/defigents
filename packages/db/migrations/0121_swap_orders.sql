CREATE TABLE "swap_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"chain" text NOT NULL,
	"sell_asset" text NOT NULL,
	"buy_asset" text NOT NULL,
	"sell_amount" numeric(78, 0) NOT NULL,
	"min_buy" numeric(78, 0) NOT NULL,
	"quoted_buy" numeric(78, 0) NOT NULL,
	"slippage_bps" integer NOT NULL,
	"mandate_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider" text,
	"router" text,
	"route_min_buy" numeric(78, 0),
	"fee" numeric(78, 0),
	"approve_tx_hash" text,
	"approve_sent_at" timestamp with time zone,
	"tx_hash" text,
	"sent_at" timestamp with time zone,
	"reason" text,
	"origin" text DEFAULT 'user' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"cancel_requested_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "swap_orders_status" CHECK ("swap_orders"."status" IN ('pending', 'approving', 'sent', 'confirmed', 'failed', 'cancelled', 'expired')),
	CONSTRAINT "swap_orders_assets" CHECK ("swap_orders"."sell_asset" <> "swap_orders"."buy_asset"),
	CONSTRAINT "swap_orders_amounts" CHECK ("swap_orders"."sell_amount" > 0 AND "swap_orders"."min_buy" > 0 AND "swap_orders"."quoted_buy" >= "swap_orders"."min_buy"),
	CONSTRAINT "swap_orders_slippage" CHECK ("swap_orders"."slippage_bps" BETWEEN 1 AND 1000),
	CONSTRAINT "swap_orders_origin" CHECK ("swap_orders"."origin" IN ('user'))
);
--> statement-breakpoint
ALTER TABLE "swap_orders" ADD CONSTRAINT "swap_orders_mandate_id_trade_mandates_id_fk" FOREIGN KEY ("mandate_id") REFERENCES "public"."trade_mandates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD CONSTRAINT "swap_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_orders" ADD CONSTRAINT "swap_orders_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "swap_orders_wallet_idx" ON "swap_orders" USING btree ("tenant_id","managed_wallet_id","created_at");--> statement-breakpoint
CREATE INDEX "swap_orders_live_idx" ON "swap_orders" USING btree ("tenant_id","managed_wallet_id") WHERE "swap_orders"."status" IN ('pending', 'approving', 'sent');