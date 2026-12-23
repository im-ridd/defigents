CREATE TABLE "strategy_versions" (
	"strategy" text NOT NULL,
	"version" integer NOT NULL,
	"stage" text DEFAULT 'draft' NOT NULL,
	"stage_since" timestamp with time zone DEFAULT now() NOT NULL,
	"definition" jsonb,
	"definition_at" timestamp with time zone,
	"results" jsonb,
	"results_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	CONSTRAINT "strategy_versions_strategy_version_pk" PRIMARY KEY("strategy","version")
);
--> statement-breakpoint
ALTER TABLE "bot_events" DROP CONSTRAINT "bot_events_kind";--> statement-breakpoint
ALTER TABLE "bot_events" ADD CONSTRAINT "bot_events_kind" CHECK ("bot_events"."kind" IN ('started', 'stopped', 'paused', 'resumed', 'renewed', 'placed', 'opened', 'closed', 'blocked', 'refused', 'unfilled', 'missed', 'error', 'retired'));