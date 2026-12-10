CREATE TABLE "airdrop_facts" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"defillama_slug" text,
	"defillama_name" text,
	"matched_by" text,
	"tvl_usd" numeric,
	"tvl_change_30d" numeric,
	"first_tvl_at" timestamp with time zone,
	"raises" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hacks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"coingecko_id" text,
	"token_symbol" text,
	"token_price_usd" numeric,
	"market_cap_usd" numeric,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_facts_matched" CHECK ("airdrop_facts"."matched_by" IN ('card', 'name')),
	CONSTRAINT "airdrop_facts_defillama" CHECK ("airdrop_facts"."defillama_slug" ~ '^[a-z0-9][a-z0-9.-]{0,99}$'),
	CONSTRAINT "airdrop_facts_coingecko" CHECK ("airdrop_facts"."coingecko_id" ~ '^[a-z0-9][a-z0-9.-]{0,99}$'),
	CONSTRAINT "airdrop_facts_amounts" CHECK ("airdrop_facts"."tvl_usd" >= 0 AND "airdrop_facts"."token_price_usd" > 0 AND "airdrop_facts"."market_cap_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "defillama_slug" text;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "coingecko_id" text;--> statement-breakpoint
ALTER TABLE "airdrop_facts" ADD CONSTRAINT "airdrop_facts_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_defillama" CHECK ("airdrop_projects"."defillama_slug" ~ '^[a-z0-9][a-z0-9.-]{0,99}$');--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_coingecko" CHECK ("airdrop_projects"."coingecko_id" ~ '^[a-z0-9][a-z0-9.-]{0,99}$');