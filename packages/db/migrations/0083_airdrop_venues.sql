CREATE TABLE "venue_accounts" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"found" boolean NOT NULL,
	"equity_usd" numeric,
	"pnl_usd" numeric,
	"newest_at" timestamp with time zone,
	"resume_at" timestamp with time zone,
	"complete" boolean DEFAULT false NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_accounts_wallet_id_venue_pk" PRIMARY KEY("wallet_id","venue"),
	CONSTRAINT "venue_accounts_venue" CHECK ("venue_accounts"."venue" IN ('pacifica')),
	CONSTRAINT "venue_accounts_equity" CHECK ("venue_accounts"."equity_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "venue_fills" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"fill_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"notional_usd" numeric NOT NULL,
	"fee_usd" numeric NOT NULL,
	"pnl_usd" numeric NOT NULL,
	CONSTRAINT "venue_fills_wallet_id_venue_fill_id_pk" PRIMARY KEY("wallet_id","venue","fill_id"),
	CONSTRAINT "venue_fills_venue" CHECK ("venue_fills"."venue" IN ('pacifica')),
	CONSTRAINT "venue_fills_notional" CHECK ("venue_fills"."notional_usd" >= 0),
	CONSTRAINT "venue_fills_id" CHECK (length("venue_fills"."fill_id") BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "venue" text;--> statement-breakpoint
ALTER TABLE "airdrop_tracking" ADD COLUMN "points" numeric;--> statement-breakpoint
ALTER TABLE "venue_accounts" ADD CONSTRAINT "venue_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_accounts" ADD CONSTRAINT "venue_accounts_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_fills" ADD CONSTRAINT "venue_fills_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_fills" ADD CONSTRAINT "venue_fills_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_accounts_tenant" ON "venue_accounts" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "venue_fills_time" ON "venue_fills" USING btree ("tenant_id","venue","at");--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_venue" CHECK ("airdrop_projects"."venue" IN ('pacifica'));--> statement-breakpoint
ALTER TABLE "airdrop_tracking" ADD CONSTRAINT "airdrop_tracking_points" CHECK ("airdrop_tracking"."points" >= 0);