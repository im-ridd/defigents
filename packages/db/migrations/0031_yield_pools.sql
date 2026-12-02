CREATE TABLE "yield_pools" (
	"pool_id" text PRIMARY KEY NOT NULL,
	"chain_id" text NOT NULL,
	"project" text NOT NULL,
	"symbol" text NOT NULL,
	"underlying" text[] NOT NULL,
	"tvl_usd" numeric NOT NULL,
	"apy" numeric,
	"apy_base" numeric,
	"apy_reward" numeric,
	"stablecoin" boolean NOT NULL,
	"il_risk" boolean NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
