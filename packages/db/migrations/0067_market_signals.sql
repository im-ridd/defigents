CREATE TABLE "market_signals" (
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"day" date NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"direction" text NOT NULL,
	"price" numeric NOT NULL,
	"facts" jsonb NOT NULL,
	CONSTRAINT "market_signals_kind_subject_day_pk" PRIMARY KEY("kind","subject","day")
);
--> statement-breakpoint
CREATE INDEX "market_signals_day_idx" ON "market_signals" USING btree ("day");