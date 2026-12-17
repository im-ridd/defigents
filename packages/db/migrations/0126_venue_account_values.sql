CREATE TABLE "venue_account_values" (
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"value" numeric(38, 18) NOT NULL,
	CONSTRAINT "venue_account_values_pkey" PRIMARY KEY("managed_wallet_id","venue","network","at"),
	CONSTRAINT "venue_account_values_network" CHECK ("venue_account_values"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "venue_account_values_value" CHECK ("venue_account_values"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "venue_account_values" ADD CONSTRAINT "venue_account_values_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_account_values_tenant_idx" ON "venue_account_values" USING btree ("tenant_id","managed_wallet_id","at");