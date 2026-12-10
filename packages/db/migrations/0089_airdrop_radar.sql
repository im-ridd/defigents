CREATE TABLE "airdrop_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"state" text DEFAULT 'new' NOT NULL,
	"state_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"project_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "airdrop_candidates_state" CHECK ("airdrop_candidates"."state" IN ('new', 'analyze', 'watch', 'ignored', 'card')),
	CONSTRAINT "airdrop_candidates_name" CHECK (length("airdrop_candidates"."name") BETWEEN 1 AND 80),
	CONSTRAINT "airdrop_candidates_note" CHECK (length("airdrop_candidates"."note") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "airdrop_proposals" ADD COLUMN "candidate_id" uuid;--> statement-breakpoint
ALTER TABLE "airdrop_candidates" ADD CONSTRAINT "airdrop_candidates_project_id_airdrop_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."airdrop_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airdrop_proposals" ADD CONSTRAINT "airdrop_proposals_candidate_id_airdrop_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."airdrop_candidates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "airdrop_proposals_candidate" ON "airdrop_proposals" USING btree ("candidate_id");