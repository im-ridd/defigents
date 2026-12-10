CREATE TABLE "airdrop_task_log" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"day" date NOT NULL,
	"title" text NOT NULL,
	CONSTRAINT "airdrop_task_log_tenant_id_project_id_task_id_day_pk" PRIMARY KEY("tenant_id","project_id","task_id","day"),
	CONSTRAINT "airdrop_task_log_title" CHECK (length("airdrop_task_log"."title") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD COLUMN "referral" jsonb;--> statement-breakpoint
ALTER TABLE "airdrop_tracking" ADD COLUMN "accounts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "airdrop_task_log" ADD CONSTRAINT "airdrop_task_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_task_log" ADD CONSTRAINT "airdrop_task_log_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_projects" ADD CONSTRAINT "airdrop_projects_referral" CHECK (jsonb_typeof("airdrop_projects"."referral") = 'object' AND "airdrop_projects"."referral"->>'url' ~ '^https://' AND length("airdrop_projects"."referral"->>'url') <= 2048);--> statement-breakpoint
ALTER TABLE "airdrop_tracking" ADD CONSTRAINT "airdrop_tracking_accounts" CHECK (jsonb_array_length("airdrop_tracking"."accounts") <= 10);