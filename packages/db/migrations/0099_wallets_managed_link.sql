ALTER TABLE "wallets" ADD COLUMN "managed_wallet_id" uuid;--> statement-breakpoint
CREATE INDEX "wallets_managed_wallet_idx" ON "wallets" USING btree ("managed_wallet_id") WHERE "wallets"."managed_wallet_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_managed_kind" CHECK ("wallets"."managed_wallet_id" IS NULL OR "wallets"."kind" = 'execution');