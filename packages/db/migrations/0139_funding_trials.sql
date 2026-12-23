CREATE TABLE "funding_trial_equity" (
	"trial_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"equity" numeric NOT NULL,
	CONSTRAINT "funding_trial_equity_trial_id_at_pk" PRIMARY KEY("trial_id","at")
);
--> statement-breakpoint
CREATE TABLE "funding_trial_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trial_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "funding_trials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"config" jsonb NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stepped_at" timestamp with time zone,
	"stopped_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "funding_trial_equity" ADD CONSTRAINT "funding_trial_equity_trial_id_funding_trials_id_fk" FOREIGN KEY ("trial_id") REFERENCES "public"."funding_trials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "funding_trial_events" ADD CONSTRAINT "funding_trial_events_trial_id_funding_trials_id_fk" FOREIGN KEY ("trial_id") REFERENCES "public"."funding_trials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "funding_trial_events_idx" ON "funding_trial_events" USING btree ("trial_id","at");