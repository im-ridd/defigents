CREATE TABLE "agents_activations" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"notice_version" integer NOT NULL,
	"activated_by" uuid,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "managed_keys" (
	"wallet_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"dek" text NOT NULL,
	"secret" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "managed_wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"goal" text NOT NULL,
	"origin" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"evm_address" text,
	"solana_address" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"last_exported_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "managed_wallets_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "managed_wallets_name" CHECK (length("managed_wallets"."name") BETWEEN 1 AND 60),
	CONSTRAINT "managed_wallets_goal" CHECK ("managed_wallets"."goal" IN ('trading', 'airdrops', 'arbitrage', 'funding', 'other')),
	CONSTRAINT "managed_wallets_origin" CHECK ("managed_wallets"."origin" IN ('created', 'imported')),
	CONSTRAINT "managed_wallets_state" CHECK ("managed_wallets"."state" IN ('pending', 'active')),
	CONSTRAINT "managed_wallets_address" CHECK ("managed_wallets"."evm_address" IS NOT NULL OR "managed_wallets"."solana_address" IS NOT NULL),
	CONSTRAINT "managed_wallets_confirmed" CHECK ("managed_wallets"."state" = 'pending' OR "managed_wallets"."confirmed_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "signer_platform" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"salt" text NOT NULL,
	"kdf" jsonb NOT NULL,
	"check_value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signer_platform_single_row" CHECK ("signer_platform"."id")
);
--> statement-breakpoint
ALTER TABLE "agents_activations" ADD CONSTRAINT "agents_activations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents_activations" ADD CONSTRAINT "agents_activations_activated_by_users_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_keys" ADD CONSTRAINT "managed_keys_wallet_fk" FOREIGN KEY ("tenant_id","wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_wallets" ADD CONSTRAINT "managed_wallets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_wallets" ADD CONSTRAINT "managed_wallets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "managed_wallets_tenant_idx" ON "managed_wallets" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "managed_wallets_evm_idx" ON "managed_wallets" USING btree ("tenant_id","evm_address") WHERE "managed_wallets"."evm_address" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "managed_wallets_solana_idx" ON "managed_wallets" USING btree ("tenant_id","solana_address") WHERE "managed_wallets"."solana_address" IS NOT NULL;