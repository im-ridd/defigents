CREATE TABLE "candidate_positions" (
	"address" text NOT NULL,
	"asset" text NOT NULL,
	"side" text NOT NULL,
	"size" numeric NOT NULL,
	"entry_price" numeric,
	"value" numeric NOT NULL,
	"unrealized_pnl" numeric NOT NULL,
	"leverage" numeric,
	"account_value" numeric NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_positions_address_asset_pk" PRIMARY KEY("address","asset"),
	CONSTRAINT "candidate_positions_side" CHECK ("candidate_positions"."side" IN ('long', 'short'))
);
--> statement-breakpoint
CREATE TABLE "positioning_history" (
	"ts" timestamp with time zone NOT NULL,
	"cohort" text NOT NULL,
	"asset" text NOT NULL,
	"longs" smallint NOT NULL,
	"shorts" smallint NOT NULL,
	"long_usd" numeric NOT NULL,
	"short_usd" numeric NOT NULL,
	"traders" smallint NOT NULL,
	CONSTRAINT "positioning_history_cohort_asset_ts_pk" PRIMARY KEY("cohort","asset","ts")
);
--> statement-breakpoint
ALTER TABLE "candidate_positions" ADD CONSTRAINT "candidate_positions_address_trader_candidates_address_fk" FOREIGN KEY ("address") REFERENCES "public"."trader_candidates"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidate_positions_asset_idx" ON "candidate_positions" USING btree ("asset");