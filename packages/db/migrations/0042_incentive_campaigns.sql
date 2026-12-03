CREATE TABLE "incentive_campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"chain_id" text NOT NULL,
	"name" text NOT NULL,
	"action" text NOT NULL,
	"protocol" text,
	"protocol_name" text,
	"protocol_url" text,
	"deposit_symbols" text[] NOT NULL,
	"deposit_prices" numeric[] NOT NULL,
	"tvl_usd" numeric NOT NULL,
	"apr" numeric NOT NULL,
	"native_apr" numeric,
	"reward_symbols" text[] NOT NULL,
	"ends_at" timestamp with time zone,
	"url" text,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
