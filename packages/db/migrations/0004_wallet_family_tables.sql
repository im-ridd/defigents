CREATE TABLE "assets" (
	"id" text PRIMARY KEY NOT NULL,
	"chain_id" text NOT NULL,
	"symbol" text,
	"name" text,
	"decimals" integer,
	"logo_url" text,
	"spam" boolean,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "balance_snapshot_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "balance_snapshot_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"covered" text[] DEFAULT '{}'::text[] NOT NULL,
	"failed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "balance_snapshot_runs_wallet_ts_unique" UNIQUE("wallet_id","ts")
);
--> statement-breakpoint
CREATE TABLE "prices" (
	"asset_id" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"usd" numeric NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "prices_asset_id_ts_pk" PRIMARY KEY("asset_id","ts")
);
--> statement-breakpoint
CREATE TABLE "wallet_chains" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" text NOT NULL,
	"source" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_chains_wallet_id_chain_id_pk" PRIMARY KEY("wallet_id","chain_id")
);
--> statement-breakpoint
-- Wallets become "address per chain family" (ADR 0008). Existing CAIP-10 rows are converted:
-- namespace = first segment, address = last segment. Runs as the owner (superuser in the
-- container), so forced RLS does not hide rows from the backfill.
ALTER TABLE "wallets" ADD COLUMN "namespace" text;--> statement-breakpoint
ALTER TABLE "wallets" ADD COLUMN "address" text;--> statement-breakpoint
UPDATE "wallets" SET "namespace" = split_part("account_id", ':', 1), "address" = regexp_replace("account_id", '^.*:', '');--> statement-breakpoint
ALTER TABLE "wallets" ALTER COLUMN "namespace" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "wallets" ALTER COLUMN "address" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "wallets" ADD COLUMN "chains_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_chain_id_chains_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chains"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_snapshot_runs" ADD CONSTRAINT "balance_snapshot_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_snapshot_runs" ADD CONSTRAINT "balance_snapshot_runs_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_chains" ADD CONSTRAINT "wallet_chains_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_chains" ADD CONSTRAINT "wallet_chains_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_chains" ADD CONSTRAINT "wallet_chains_chain_id_chains_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chains"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_chain_idx" ON "assets" USING btree ("chain_id");--> statement-breakpoint
CREATE INDEX "balance_snapshot_runs_tenant_idx" ON "balance_snapshot_runs" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "wallet_chains_tenant_idx" ON "wallet_chains" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_tenant_address_unique" UNIQUE("tenant_id","namespace","address");