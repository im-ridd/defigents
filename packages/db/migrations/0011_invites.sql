ALTER TABLE "bootstrap_tokens" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "bootstrap_tokens" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "bootstrap_tokens" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "bootstrap_tokens" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bootstrap_tokens" ADD CONSTRAINT "bootstrap_tokens_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bootstrap_tokens_created_by_idx" ON "bootstrap_tokens" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "bootstrap_tokens" ADD CONSTRAINT "bootstrap_tokens_id_unique" UNIQUE("id");