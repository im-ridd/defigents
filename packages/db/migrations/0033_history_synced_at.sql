ALTER TABLE "history_sync" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
-- Rows whose last write was a successful step (errors set last_error): that step synced them.
UPDATE "history_sync" SET "synced_at" = "updated_at" WHERE "last_error" IS NULL AND "state" <> '';
