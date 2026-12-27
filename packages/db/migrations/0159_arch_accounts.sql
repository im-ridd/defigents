CREATE TABLE "arch_accounts" (
	"managed_wallet_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"address" text NOT NULL,
	"evm_deposit_address" text NOT NULL,
	"solana_deposit_address" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arch_accounts_pkey" PRIMARY KEY("tenant_id","managed_wallet_id"),
	CONSTRAINT "arch_accounts_address" CHECK ("arch_accounts"."address" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "arch_accounts_evm" CHECK ("arch_accounts"."evm_deposit_address" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "arch_accounts_solana" CHECK ("arch_accounts"."solana_deposit_address" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$')
);
--> statement-breakpoint
ALTER TABLE "arch_accounts" ADD CONSTRAINT "arch_accounts_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;