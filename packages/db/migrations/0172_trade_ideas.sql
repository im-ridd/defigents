CREATE TABLE "trade_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"signal" text NOT NULL,
	"coin" text NOT NULL,
	"side" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"entry" numeric NOT NULL,
	"stop" numeric NOT NULL,
	"target" numeric,
	"until" timestamp with time zone,
	"trailing" double precision,
	"facts" jsonb NOT NULL,
	"progress" jsonb NOT NULL,
	"ending" text,
	"ended_at" timestamp with time zone,
	"exit" numeric,
	"result" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_ideas_plan" CHECK ("trade_ideas"."side" IN ('long', 'short') AND "trade_ideas"."entry" > 0 AND "trade_ideas"."stop" > 0 AND ("trade_ideas"."target" IS NULL OR "trade_ideas"."target" > 0) AND ("trade_ideas"."stop" < "trade_ideas"."entry") = ("trade_ideas"."side" = 'long')),
	CONSTRAINT "trade_ideas_ending" CHECK (("trade_ideas"."ending" IS NULL) = ("trade_ideas"."ended_at" IS NULL) AND ("trade_ideas"."ending" IS NULL) = ("trade_ideas"."exit" IS NULL) AND ("trade_ideas"."ending" IS NULL) = ("trade_ideas"."result" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "trade_ideas_signal_uq" ON "trade_ideas" USING btree ("signal","coin","at");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_ideas_open_uq" ON "trade_ideas" USING btree ("signal","coin") WHERE "trade_ideas"."ending" IS NULL;--> statement-breakpoint
CREATE INDEX "trade_ideas_at_idx" ON "trade_ideas" USING btree ("at");