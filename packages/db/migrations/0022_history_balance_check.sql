ALTER TABLE "history_sync" ADD COLUMN "covered_block" bigint;--> statement-breakpoint
ALTER TABLE "history_sync" ADD COLUMN "checked_block" bigint;--> statement-breakpoint
ALTER TABLE "history_sync" ADD COLUMN "checked_balance" numeric(78, 0);