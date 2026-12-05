CREATE TABLE "smart_money_lists" (
	"source" text NOT NULL,
	"scope" text NOT NULL,
	"address" text NOT NULL,
	"label" text,
	"pnl_usd" numeric NOT NULL,
	"roi" numeric,
	"trades" integer,
	"rank" integer NOT NULL,
	"listed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "smart_money_lists_source_scope_address_pk" PRIMARY KEY("source","scope","address"),
	CONSTRAINT "smart_money_lists_scope" CHECK ("smart_money_lists"."scope" IN ('hyperliquid', 'evm')),
	CONSTRAINT "smart_money_lists_address" CHECK ("smart_money_lists"."address" ~ '^0x[0-9a-f]{40}$')
);
--> statement-breakpoint
CREATE TABLE "tracked_balances" (
	"address" text NOT NULL,
	"chain_id" text NOT NULL,
	"asset" text NOT NULL,
	"quantity" numeric NOT NULL,
	"price_usd" numeric,
	"value_usd" numeric,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_balances_address_asset_pk" PRIMARY KEY("address","asset")
);
--> statement-breakpoint
CREATE TABLE "tracked_sync" (
	"address" text NOT NULL,
	"chain_id" text NOT NULL,
	"state" text,
	"complete" boolean DEFAULT false NOT NULL,
	"last_error" text,
	"synced_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_sync_address_chain_id_pk" PRIMARY KEY("address","chain_id")
);
--> statement-breakpoint
ALTER TABLE "tracked_addresses" ADD COLUMN "evm_chains" text[];--> statement-breakpoint
ALTER TABLE "tracked_addresses" ADD COLUMN "chains_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracked_addresses" ADD COLUMN "balances_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracked_addresses" ADD COLUMN "evm_error" text;--> statement-breakpoint
ALTER TABLE "tracked_addresses" ADD COLUMN "evm_error_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracked_balances" ADD CONSTRAINT "tracked_balances_address_tracked_addresses_address_fk" FOREIGN KEY ("address") REFERENCES "public"."tracked_addresses"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_sync" ADD CONSTRAINT "tracked_sync_address_tracked_addresses_address_fk" FOREIGN KEY ("address") REFERENCES "public"."tracked_addresses"("address") ON DELETE cascade ON UPDATE no action;