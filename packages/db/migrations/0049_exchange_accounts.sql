CREATE TABLE "exchange_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"exchange" text NOT NULL,
	"label" text NOT NULL,
	"key_hint" text NOT NULL,
	"credentials" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"permissions" jsonb,
	"status_detail" text,
	"checked_at" timestamp with time zone,
	"wallet_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_accounts_exchange" CHECK ("exchange_accounts"."exchange" IN ('htx', 'binance', 'bybit', 'okx')),
	CONSTRAINT "exchange_accounts_status" CHECK ("exchange_accounts"."status" IN ('pending', 'ok', 'refused', 'error'))
);
--> statement-breakpoint
ALTER TABLE "exchange_accounts" ADD CONSTRAINT "exchange_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_accounts" ADD CONSTRAINT "exchange_accounts_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exchange_accounts_tenant_idx" ON "exchange_accounts" USING btree ("tenant_id");