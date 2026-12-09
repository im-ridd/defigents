CREATE TABLE "airdrop_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"ticker" text,
	"category" text NOT NULL,
	"status" text NOT NULL,
	"chains" text[] DEFAULT '{}' NOT NULL,
	"raised_usd" numeric,
	"backers" text[] DEFAULT '{}' NOT NULL,
	"cost" text,
	"why" text DEFAULT '' NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deadlines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_projects_name_length" CHECK (length("airdrop_projects"."name") BETWEEN 1 AND 80),
	CONSTRAINT "airdrop_projects_ticker" CHECK (length("airdrop_projects"."ticker") BETWEEN 1 AND 20),
	CONSTRAINT "airdrop_projects_category" CHECK ("airdrop_projects"."category" IN ('perp_dex', 'dex_or_defi', 'testnet', 'quests', 'points_program', 'node', 'nft', 'wallet_or_app', 'other')),
	CONSTRAINT "airdrop_projects_status" CHECK ("airdrop_projects"."status" IN ('farming', 'snapshot', 'claim', 'ended')),
	CONSTRAINT "airdrop_projects_cost" CHECK ("airdrop_projects"."cost" IN ('free', 'low', 'medium', 'high')),
	CONSTRAINT "airdrop_projects_raised" CHECK ("airdrop_projects"."raised_usd" >= 0),
	CONSTRAINT "airdrop_projects_why" CHECK (length("airdrop_projects"."why") <= 4000),
	CONSTRAINT "airdrop_projects_source" CHECK ("airdrop_projects"."source_url" ~ '^https://' AND length("airdrop_projects"."source_url") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "airdrop_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"repeat" text DEFAULT 'once' NOT NULL,
	CONSTRAINT "airdrop_tasks_title" CHECK (length("airdrop_tasks"."title") BETWEEN 1 AND 200),
	CONSTRAINT "airdrop_tasks_url" CHECK ("airdrop_tasks"."url" ~ '^https://' AND length("airdrop_tasks"."url") <= 2048),
	CONSTRAINT "airdrop_tasks_repeat" CHECK ("airdrop_tasks"."repeat" IN ('once', 'daily', 'weekly'))
);
--> statement-breakpoint
CREATE TABLE "airdrop_tracking" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"state" text NOT NULL,
	"wallet_ids" uuid[] DEFAULT '{}' NOT NULL,
	"tasks_done" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"spent_usd" numeric,
	"notes" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_tracking_tenant_id_project_id_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "airdrop_tracking_state" CHECK ("airdrop_tracking"."state" IN ('watching', 'farming', 'done', 'skipped')),
	CONSTRAINT "airdrop_tracking_spent" CHECK ("airdrop_tracking"."spent_usd" >= 0),
	CONSTRAINT "airdrop_tracking_notes" CHECK (length("airdrop_tracking"."notes") <= 2000),
	CONSTRAINT "airdrop_tracking_wallets" CHECK (cardinality("airdrop_tracking"."wallet_ids") <= 50)
);
--> statement-breakpoint
CREATE TABLE "airdrop_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"text" text NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_updates_text" CHECK (length("airdrop_updates"."text") BETWEEN 1 AND 4000),
	CONSTRAINT "airdrop_updates_source" CHECK ("airdrop_updates"."source_url" ~ '^https://' AND length("airdrop_updates"."source_url") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "airdrop_tasks" ADD CONSTRAINT "airdrop_tasks_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_tracking" ADD CONSTRAINT "airdrop_tracking_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_tracking" ADD CONSTRAINT "airdrop_tracking_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_updates" ADD CONSTRAINT "airdrop_updates_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "airdrop_projects_name" ON "airdrop_projects" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "airdrop_tasks_project" ON "airdrop_tasks" USING btree ("project_id","position");--> statement-breakpoint
CREATE INDEX "airdrop_updates_project" ON "airdrop_updates" USING btree ("project_id","posted_at");