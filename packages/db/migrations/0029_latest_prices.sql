CREATE TABLE "latest_prices" (
	"asset_id" text PRIMARY KEY NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"usd" numeric NOT NULL,
	"source" text NOT NULL
);
