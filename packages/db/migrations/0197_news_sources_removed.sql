ALTER TABLE "news_sources" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "news_sources_name" ON "news_sources" USING btree (lower("source"));