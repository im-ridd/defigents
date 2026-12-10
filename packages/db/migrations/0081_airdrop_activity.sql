ALTER TABLE "airdrop_projects" ADD COLUMN "contracts" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD COLUMN "programs" text[];--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_contracts" CHECK (cardinality("airdrop_projects"."contracts") <= 20);