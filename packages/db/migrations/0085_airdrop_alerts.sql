CREATE TABLE "airdrop_alert_dismissals" (
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_alert_dismissals_tenant_id_key_pk" PRIMARY KEY("tenant_id","key"),
	CONSTRAINT "airdrop_alert_dismissals_key" CHECK (length("airdrop_alert_dismissals"."key") BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE TABLE "claimable_rewards" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"source" text NOT NULL,
	"chain_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"symbol" text NOT NULL,
	"decimals" smallint NOT NULL,
	"claimable" numeric NOT NULL,
	"pending" numeric NOT NULL,
	"price_usd" numeric,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claimable_rewards_wallet_id_source_chain_id_asset_id_pk" PRIMARY KEY("wallet_id","source","chain_id","asset_id"),
	CONSTRAINT "claimable_rewards_source" CHECK ("claimable_rewards"."source" IN ('merkl')),
	CONSTRAINT "claimable_rewards_symbol" CHECK (length("claimable_rewards"."symbol") BETWEEN 1 AND 40),
	CONSTRAINT "claimable_rewards_decimals" CHECK ("claimable_rewards"."decimals" BETWEEN 0 AND 255),
	CONSTRAINT "claimable_rewards_amounts" CHECK ("claimable_rewards"."claimable" >= 0 AND "claimable_rewards"."pending" >= 0),
	CONSTRAINT "claimable_rewards_price" CHECK ("claimable_rewards"."price_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "airdrop_alert_dismissals" ADD CONSTRAINT "airdrop_alert_dismissals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claimable_rewards" ADD CONSTRAINT "claimable_rewards_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claimable_rewards" ADD CONSTRAINT "claimable_rewards_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claimable_rewards_tenant" ON "claimable_rewards" USING btree ("tenant_id");