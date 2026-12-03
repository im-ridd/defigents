CREATE TABLE "price_candles" (
	"asset_id" text NOT NULL,
	"interval" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"open" numeric NOT NULL,
	"high" numeric NOT NULL,
	"low" numeric NOT NULL,
	"close" numeric NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_candles_asset_id_interval_start_at_pk" PRIMARY KEY("asset_id","interval","start_at")
);
