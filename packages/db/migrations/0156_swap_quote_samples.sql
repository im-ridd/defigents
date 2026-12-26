CREATE TABLE "swap_quote_samples" (
	"round_at" timestamp with time zone NOT NULL,
	"provider" text NOT NULL,
	"sell_asset" text NOT NULL,
	"buy_asset" text NOT NULL,
	"usd" integer NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"sell_amount" numeric NOT NULL,
	"sell_price" numeric NOT NULL,
	"buy_price" numeric NOT NULL,
	"app_fee_bps" integer NOT NULL,
	"expected_buy" numeric,
	"min_buy" numeric,
	"seconds" integer,
	"missing" text,
	"detail" text,
	CONSTRAINT "swap_quote_samples_pk" PRIMARY KEY("round_at","provider","sell_asset","buy_asset","usd")
);
