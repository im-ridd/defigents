-- Agents 1a-3: a pending managed wallet exists before the signer derived its addresses (its key needs
-- the row first), and managed_keys is keyed by (tenant, wallet) like its foreign key, so a wallet id
-- under the wrong workspace reads as "no such wallet" and never as "already has a key".
ALTER TABLE "managed_wallets" DROP CONSTRAINT "managed_wallets_address";--> statement-breakpoint
ALTER TABLE "managed_wallets" ADD CONSTRAINT "managed_wallets_address" CHECK ("managed_wallets"."state" = 'pending' OR "managed_wallets"."evm_address" IS NOT NULL OR "managed_wallets"."solana_address" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "managed_keys" DROP CONSTRAINT "managed_keys_pkey";--> statement-breakpoint
ALTER TABLE "managed_keys" ADD CONSTRAINT "managed_keys_pkey" PRIMARY KEY("tenant_id","wallet_id");
