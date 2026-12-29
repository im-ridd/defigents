ALTER TABLE "swap_coins" ADD COLUMN "taken_by" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "swap_coins" ADD COLUMN "verified" boolean DEFAULT true NOT NULL;