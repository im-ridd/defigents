CREATE TABLE "followed_wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"address" text NOT NULL,
	"label" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "followed_wallets_tenant_address" UNIQUE("tenant_id","address"),
	CONSTRAINT "followed_wallets_address" CHECK ("followed_wallets"."address" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "followed_wallets_label" CHECK (length("followed_wallets"."label") BETWEEN 1 AND 100),
	CONSTRAINT "followed_wallets_note" CHECK (length("followed_wallets"."note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "tracked_addresses" (
	"address" text PRIMARY KEY NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"perp_account_value" numeric,
	"positions_at" timestamp with time zone,
	"fills_cursor" timestamp with time zone,
	"fills_at" timestamp with time zone,
	"perp_curves" jsonb,
	"perp_pnl_week" numeric,
	"perp_pnl_month" numeric,
	"curves_at" timestamp with time zone,
	"perp_error" text,
	"perp_error_at" timestamp with time zone,
	CONSTRAINT "tracked_addresses_address" CHECK ("tracked_addresses"."address" ~ '^0x[0-9a-f]{40}$')
);
--> statement-breakpoint
CREATE TABLE "tracked_events" (
	"ts" timestamp with time zone NOT NULL,
	"address" text NOT NULL,
	"source" text NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"asset" text NOT NULL,
	"side" text,
	"quantity" numeric NOT NULL,
	"price" numeric,
	"value_usd" numeric,
	"position_after" numeric,
	"realized_pnl" numeric,
	"fee" numeric,
	"hash" text,
	"approximate" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tracked_events_address_source_ref_ts_pk" PRIMARY KEY("address","source","ref","ts")
);
--> statement-breakpoint
CREATE TABLE "tracked_perp_positions" (
	"address" text NOT NULL,
	"asset" text NOT NULL,
	"side" text NOT NULL,
	"size" numeric NOT NULL,
	"entry_price" numeric,
	"value" numeric NOT NULL,
	"unrealized_pnl" numeric NOT NULL,
	"leverage" numeric,
	"liquidation_price" numeric,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_perp_positions_address_asset_pk" PRIMARY KEY("address","asset"),
	CONSTRAINT "tracked_perp_positions_side" CHECK ("tracked_perp_positions"."side" IN ('long', 'short'))
);
--> statement-breakpoint
CREATE TABLE "trader_candidates" (
	"address" text PRIMARY KEY NOT NULL,
	"display_name" text,
	"account_value" numeric NOT NULL,
	"pnl_day" numeric NOT NULL,
	"roi_day" numeric NOT NULL,
	"pnl_week" numeric NOT NULL,
	"roi_week" numeric NOT NULL,
	"pnl_month" numeric NOT NULL,
	"roi_month" numeric NOT NULL,
	"volume_month" numeric NOT NULL,
	"pnl_all_time" numeric NOT NULL,
	"roi_all_time" numeric NOT NULL,
	"volume_all_time" numeric NOT NULL,
	"analysis_rank" integer,
	"listed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"analyzed_at" timestamp with time zone,
	"analysis_error" text,
	"positive_fortnights" smallint,
	"fortnights" smallint,
	"return_30d" numeric,
	"return_90d" numeric,
	"max_drawdown" numeric,
	"direction" text,
	"leverage" numeric,
	"open_positions" smallint,
	"style" text,
	"fills_per_day" numeric,
	"median_hold_hours" numeric,
	"maker_share" numeric,
	CONSTRAINT "trader_candidates_address" CHECK ("trader_candidates"."address" ~ '^0x[0-9a-f]{40}$')
);
--> statement-breakpoint
ALTER TABLE "followed_wallets" ADD CONSTRAINT "followed_wallets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_perp_positions" ADD CONSTRAINT "tracked_perp_positions_address_tracked_addresses_address_fk" FOREIGN KEY ("address") REFERENCES "public"."tracked_addresses"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tracked_events_address_ts_idx" ON "tracked_events" USING btree ("address","ts" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "trader_candidates_rank_idx" ON "trader_candidates" USING btree ("analysis_rank");