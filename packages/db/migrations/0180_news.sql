CREATE TABLE "news_posts" (
	"source" text NOT NULL,
	"post_id" integer NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"text" text NOT NULL,
	"url" text NOT NULL,
	"image_url" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"story_id" uuid,
	"by_model" boolean DEFAULT false NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_posts_source_post_id_pk" PRIMARY KEY("source","post_id"),
	CONSTRAINT "news_posts_state" CHECK ("news_posts"."state" IN ('pending', 'kept', 'left_out', 'failed')),
	CONSTRAINT "news_posts_reason" CHECK (("news_posts"."state" = 'left_out') = ("news_posts"."reason" IS NOT NULL) AND length("news_posts"."reason") <= 40),
	CONSTRAINT "news_posts_text" CHECK (length("news_posts"."text") <= 8000),
	CONSTRAINT "news_posts_links" CHECK ("news_posts"."url" ~ '^https://' AND length("news_posts"."url") <= 2048 AND "news_posts"."image_url" ~ '^https://' AND length("news_posts"."image_url") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "news_sources" (
	"source" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_sources_values" CHECK ("news_sources"."source" ~ '^telegram:[A-Za-z0-9_]{5,32}$' AND length("news_sources"."title") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE TABLE "news_stories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"topic" text NOT NULL,
	"reach" text NOT NULL,
	"importance" smallint NOT NULL,
	"coins" text[] NOT NULL,
	"first_posted_at" timestamp with time zone NOT NULL,
	"last_posted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_stories_values" CHECK (length("news_stories"."title") BETWEEN 1 AND 200 AND length("news_stories"."summary") <= 1000 AND "news_stories"."importance" BETWEEN 1 AND 3
          AND "news_stories"."reach" IN ('crypto', 'world') AND cardinality("news_stories"."coins") <= 40
          AND "news_stories"."topic" IN ('market', 'regulation', 'security', 'projects', 'economy'))
);
--> statement-breakpoint
ALTER TABLE "news_posts" ADD CONSTRAINT "news_posts_source_news_sources_source_fk" FOREIGN KEY ("source") REFERENCES "public"."news_sources"("source") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_posts" ADD CONSTRAINT "news_posts_story_id_news_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."news_stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "news_posts_state" ON "news_posts" USING btree ("state","posted_at");--> statement-breakpoint
CREATE INDEX "news_posts_story" ON "news_posts" USING btree ("story_id");--> statement-breakpoint
CREATE INDEX "news_stories_last_posted" ON "news_stories" USING btree ("last_posted_at");