CREATE TABLE "market_candles" (
	"market" text NOT NULL,
	"interval" text NOT NULL,
	"source" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"open" numeric NOT NULL,
	"high" numeric NOT NULL,
	"low" numeric NOT NULL,
	"close" numeric NOT NULL,
	"volume" numeric NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_candles_market_interval_source_start_at_pk" PRIMARY KEY("market","interval","source","start_at")
);
