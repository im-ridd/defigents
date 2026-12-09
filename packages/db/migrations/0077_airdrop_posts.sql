CREATE TABLE "airdrop_posts" (
	"source" text NOT NULL,
	"post_id" integer NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"text" text NOT NULL,
	"url" text,
	"reply_to" integer,
	"state" text NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"kind" text,
	"summary" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_posts_source_post_id_pk" PRIMARY KEY("source","post_id"),
	CONSTRAINT "airdrop_posts_state" CHECK ("airdrop_posts"."state" IN ('pending', 'read', 'failed', 'skipped')),
	CONSTRAINT "airdrop_posts_text" CHECK (length("airdrop_posts"."text") <= 8000),
	CONSTRAINT "airdrop_posts_url" CHECK ("airdrop_posts"."url" ~ '^https://' AND length("airdrop_posts"."url") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "airdrop_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"post_id" integer NOT NULL,
	"project_id" uuid,
	"name" text NOT NULL,
	"project" jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "airdrop_proposals_state" CHECK ("airdrop_proposals"."state" IN ('open', 'approved', 'dismissed')),
	CONSTRAINT "airdrop_proposals_name" CHECK (length("airdrop_proposals"."name") BETWEEN 1 AND 80)
);
--> statement-breakpoint
ALTER TABLE "airdrop_proposals" ADD CONSTRAINT "airdrop_proposals_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_proposals" ADD CONSTRAINT "airdrop_proposals_source_post_id_airdrop_posts_source_post_id_fk" FOREIGN KEY ("source","post_id") REFERENCES "public"."airdrop_posts"("source","post_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "airdrop_posts_pending" ON "airdrop_posts" USING btree ("state","posted_at");--> statement-breakpoint
CREATE INDEX "airdrop_proposals_open" ON "airdrop_proposals" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "airdrop_proposals_post" ON "airdrop_proposals" USING btree ("source","post_id");