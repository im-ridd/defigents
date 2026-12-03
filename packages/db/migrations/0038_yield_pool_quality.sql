ALTER TABLE "yield_pools" ADD COLUMN "apy_mean_30d" numeric;--> statement-breakpoint
ALTER TABLE "yield_pools" ADD COLUMN "apy_days" integer;--> statement-breakpoint
ALTER TABLE "yield_pools" ADD COLUMN "outlier" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "yield_pools" ADD COLUMN "reward_symbols" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "yield_pools" ADD COLUMN "url" text;