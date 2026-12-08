ALTER TABLE "trader_candidates" ADD COLUMN "vault_name" text;--> statement-breakpoint
ALTER TABLE "trader_candidates" ADD COLUMN "vault_leader" text;--> statement-breakpoint
ALTER TABLE "trader_candidates" ADD COLUMN "vault_tvl" numeric;--> statement-breakpoint
ALTER TABLE "trader_candidates" ADD COLUMN "vault_apr" numeric;--> statement-breakpoint
ALTER TABLE "trader_candidates" ADD CONSTRAINT "trader_candidates_vault" CHECK (("trader_candidates"."vault_name" IS NULL) = ("trader_candidates"."vault_tvl" IS NULL) AND ("trader_candidates"."vault_name" IS NULL) = ("trader_candidates"."vault_leader" IS NULL));