CREATE TABLE "strategy_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"strategy" text NOT NULL,
	"version" integer NOT NULL,
	"market" text NOT NULL,
	"timeframe" text NOT NULL,
	"params" jsonb NOT NULL,
	"costs" jsonb NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"verify_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"origin" text NOT NULL,
	"error" text,
	"report" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "strategy_runs_created_idx" ON "strategy_runs" USING btree ("created_at");