CREATE TABLE "engine_leases" (
	"managed_wallet_id" uuid PRIMARY KEY NOT NULL,
	"holder" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"order_id" uuid,
	"kind" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_events_kind" CHECK ("trade_events"."kind" IN ('foreign-order', 'foreign-fill', 'order-corrected', 'order-conflict', 'risk-refused', 'signer-refused'))
);
--> statement-breakpoint
CREATE TABLE "trade_fills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"fill_id" text NOT NULL,
	"order_id" uuid,
	"venue_order_id" text NOT NULL,
	"market" text NOT NULL,
	"side" text NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	"price" numeric(38, 18) NOT NULL,
	"fee" numeric(38, 18) NOT NULL,
	"closed_pnl" numeric(38, 18) DEFAULT '0' NOT NULL,
	"kind" text DEFAULT 'trade' NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "trade_fills_network" CHECK ("trade_fills"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "trade_fills_side" CHECK ("trade_fills"."side" IN ('buy', 'sell')),
	CONSTRAINT "trade_fills_size" CHECK ("trade_fills"."size" > 0 AND "trade_fills"."price" > 0),
	CONSTRAINT "trade_fills_kind" CHECK ("trade_fills"."kind" IN ('trade', 'liquidation', 'adl'))
);
--> statement-breakpoint
CREATE TABLE "trade_funding" (
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"market" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"amount" numeric(38, 18) NOT NULL,
	"rate" numeric(38, 18) NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	CONSTRAINT "trade_funding_pkey" PRIMARY KEY("managed_wallet_id","venue","network","market","at"),
	CONSTRAINT "trade_funding_network" CHECK ("trade_funding"."network" IN ('mainnet', 'testnet'))
);
--> statement-breakpoint
CREATE TABLE "trade_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"market" text NOT NULL,
	"side" text NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	"order_type" jsonb NOT NULL,
	"reduce_only" boolean DEFAULT false NOT NULL,
	"leverage" integer,
	"cross_margin" boolean DEFAULT false NOT NULL,
	"execution" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"filled" numeric(38, 18) DEFAULT '0' NOT NULL,
	"venue_order_id" text,
	"reason" text,
	"send_by" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"parent_order_id" uuid,
	"mandate_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_orders_network" CHECK ("trade_orders"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "trade_orders_side" CHECK ("trade_orders"."side" IN ('buy', 'sell')),
	CONSTRAINT "trade_orders_execution" CHECK ("trade_orders"."execution" IN ('native', 'synthetic')),
	CONSTRAINT "trade_orders_status" CHECK ("trade_orders"."status" IN ('pending', 'submitted', 'open', 'partially_filled', 'filled', 'cancelled', 'rejected', 'expired', 'unknown')),
	CONSTRAINT "trade_orders_size" CHECK ("trade_orders"."size" > 0 AND "trade_orders"."filled" >= 0 AND "trade_orders"."filled" <= "trade_orders"."size"),
	CONSTRAINT "trade_orders_leverage" CHECK ("trade_orders"."leverage" IS NULL OR "trade_orders"."leverage" BETWEEN 1 AND 100),
	CONSTRAINT "trade_orders_type" CHECK (jsonb_typeof("trade_orders"."order_type") = 'object')
);
--> statement-breakpoint
CREATE TABLE "trade_positions" (
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"market" text NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	"entry_price" numeric(38, 18),
	"liquidation_price" numeric(38, 18),
	"leverage" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_positions_pkey" PRIMARY KEY("managed_wallet_id","venue","network","market"),
	CONSTRAINT "trade_positions_network" CHECK ("trade_positions"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "trade_positions_size" CHECK ("trade_positions"."size" <> 0)
);
--> statement-breakpoint
ALTER TABLE "trade_events" ADD CONSTRAINT "trade_events_order_id_trade_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."trade_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_events" ADD CONSTRAINT "trade_events_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_fills" ADD CONSTRAINT "trade_fills_order_id_trade_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."trade_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_fills" ADD CONSTRAINT "trade_fills_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_funding" ADD CONSTRAINT "trade_funding_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_mandate_id_trade_mandates_id_fk" FOREIGN KEY ("mandate_id") REFERENCES "public"."trade_mandates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_parent_fk" FOREIGN KEY ("parent_order_id") REFERENCES "public"."trade_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_positions" ADD CONSTRAINT "trade_positions_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_events_wallet_idx" ON "trade_events" USING btree ("tenant_id","managed_wallet_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_fills_venue_idx" ON "trade_fills" USING btree ("managed_wallet_id","venue","network","fill_id");--> statement-breakpoint
CREATE INDEX "trade_fills_wallet_idx" ON "trade_fills" USING btree ("tenant_id","managed_wallet_id","at");--> statement-breakpoint
CREATE INDEX "trade_fills_order_idx" ON "trade_fills" USING btree ("order_id") WHERE "trade_fills"."order_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "trade_funding_tenant_idx" ON "trade_funding" USING btree ("tenant_id","managed_wallet_id","at");--> statement-breakpoint
CREATE INDEX "trade_orders_wallet_idx" ON "trade_orders" USING btree ("tenant_id","managed_wallet_id","created_at");--> statement-breakpoint
CREATE INDEX "trade_orders_live_idx" ON "trade_orders" USING btree ("tenant_id","managed_wallet_id") WHERE "trade_orders"."status" IN ('pending', 'submitted', 'open', 'partially_filled', 'unknown');--> statement-breakpoint
CREATE UNIQUE INDEX "trade_orders_venue_order_idx" ON "trade_orders" USING btree ("managed_wallet_id","venue","network","venue_order_id") WHERE "trade_orders"."venue_order_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "trade_positions_tenant_idx" ON "trade_positions" USING btree ("tenant_id","managed_wallet_id");