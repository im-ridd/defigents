CREATE TABLE "market_metrics" (
	"metric" text NOT NULL,
	"subject" text NOT NULL,
	"venue" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"value" numeric NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_metrics_metric_subject_venue_ts_pk" PRIMARY KEY("metric","subject","venue","ts")
);
