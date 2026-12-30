ALTER TABLE "swap_referrals" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "swap_referrals" CASCADE;--> statement-breakpoint
ALTER TABLE "deposit_swaps" ADD COLUMN "referral_code" text;--> statement-breakpoint
ALTER TABLE "swap_referrers" ADD COLUMN "status" text DEFAULT 'waiting' NOT NULL;--> statement-breakpoint
ALTER TABLE "swap_referrers" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "deposit_swaps_referral_idx" ON "deposit_swaps" USING btree ("referral_code") WHERE "deposit_swaps"."referral_code" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swaps" ADD CONSTRAINT "deposit_swaps_referral" CHECK ("deposit_swaps"."referral_code" ~ '^[a-z2-9]{8}$');--> statement-breakpoint
ALTER TABLE "swap_referrers" ADD CONSTRAINT "swap_referrers_status" CHECK ("swap_referrers"."status" IN ('waiting', 'approved', 'refused') AND ("swap_referrers"."status" = 'waiting') = ("swap_referrers"."decided_at" IS NULL));