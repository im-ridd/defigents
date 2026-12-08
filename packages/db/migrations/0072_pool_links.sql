CREATE TABLE "pool_links" (
	"pool_id" text PRIMARY KEY NOT NULL,
	"url" text,
	"source" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
