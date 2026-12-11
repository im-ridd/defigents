ALTER TABLE "airdrop_points" ADD COLUMN "source" text DEFAULT 'noted' NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "points_source" text;--> statement-breakpoint
ALTER TABLE "airdrop_points" ADD CONSTRAINT "airdrop_points_source" CHECK ("airdrop_points"."source" IN ('noted', 'read'));--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_points_source" CHECK ("airdrop_projects"."points_source" IN ('imperial'));