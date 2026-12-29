CREATE TABLE "news_images" (
	"source" text NOT NULL,
	"post_id" integer NOT NULL,
	"mime" text,
	"bytes" "bytea",
	"stored_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_images_source_post_id_pk" PRIMARY KEY("source","post_id"),
	CONSTRAINT "news_images_mime" CHECK ("news_images"."mime" IN ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "news_images_bytes" CHECK (("news_images"."mime" IS NULL) = ("news_images"."bytes" IS NULL)),
	CONSTRAINT "news_images_size" CHECK (octet_length("news_images"."bytes") BETWEEN 1 AND 524288)
);
--> statement-breakpoint
ALTER TABLE "news_images" ADD CONSTRAINT "news_images_source_post_id_news_posts_source_post_id_fk" FOREIGN KEY ("source","post_id") REFERENCES "public"."news_posts"("source","post_id") ON DELETE cascade ON UPDATE no action;