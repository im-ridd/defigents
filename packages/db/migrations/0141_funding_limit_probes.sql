CREATE TABLE "funding_limit_probes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"posted" jsonb NOT NULL,
	"settled_at" timestamp with time zone,
	"outcome" jsonb
);
--> statement-breakpoint
CREATE INDEX "funding_limit_probes_idx" ON "funding_limit_probes" USING btree ("posted_at");