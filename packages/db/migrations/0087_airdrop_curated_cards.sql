CREATE TABLE "airdrop_logos" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_logos_mime" CHECK ("airdrop_logos"."mime" IN ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "airdrop_logos_size" CHECK (octet_length("airdrop_logos"."bytes") BETWEEN 1 AND 262144)
);
--> statement-breakpoint
CREATE TABLE "airdrop_points" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"day" date NOT NULL,
	"points" numeric NOT NULL,
	CONSTRAINT "airdrop_points_tenant_id_project_id_day_pk" PRIMARY KEY("tenant_id","project_id","day"),
	CONSTRAINT "airdrop_points_points" CHECK ("airdrop_points"."points" >= 0)
);
--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "tagline" text;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "priority" text;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "risks" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "requirements" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "capital" text;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "time_needed" text;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "key_facts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "reviewed_at" date;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "published" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_tasks" ADD COLUMN "kind" text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_logos" ADD CONSTRAINT "airdrop_logos_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_points" ADD CONSTRAINT "airdrop_points_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_points" ADD CONSTRAINT "airdrop_points_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_tagline" CHECK (length("airdrop_projects"."tagline") BETWEEN 1 AND 140);--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_priority" CHECK ("airdrop_projects"."priority" IN ('high', 'medium', 'watch'));--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_risks" CHECK (cardinality("airdrop_projects"."risks") <= 10);--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_requirements" CHECK ("airdrop_projects"."requirements" <@ ARRAY['wallet', 'email', 'x', 'discord', 'telegram', 'kyc', 'phone', 'invite_code']::text[]);--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_capital" CHECK (length("airdrop_projects"."capital") BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_time" CHECK (length("airdrop_projects"."time_needed") BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_key_facts" CHECK (jsonb_array_length("airdrop_projects"."key_facts") <= 20);--> statement-breakpoint
ALTER TABLE "airdrop_tasks" ADD CONSTRAINT "airdrop_tasks_kind" CHECK ("airdrop_tasks"."kind" IN ('onchain', 'account', 'social', 'quest', 'testnet', 'node', 'deposit', 'trading', 'referral', 'other'));