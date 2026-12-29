CREATE TABLE "deposit_swap_runs" (
	"swap_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"watch_until" timestamp with time zone NOT NULL,
	"missed_at" timestamp with time zone,
	"ignored" numeric(78, 0) DEFAULT '0' NOT NULL,
	"next_step_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "deposit_swap_runs_times" CHECK ("deposit_swap_runs"."watch_until" >= "deposit_swap_runs"."expires_at" AND "deposit_swap_runs"."ignored" >= 0)
);
--> statement-breakpoint
CREATE TABLE "deposit_swap_transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "deposit_swap_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tenant_id" uuid NOT NULL,
	"swap_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"provider" text,
	"amount" numeric(78, 0) NOT NULL,
	"fee" numeric(78, 0) NOT NULL,
	"before_units" numeric(78, 0),
	"hash" text NOT NULL,
	"signed" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "deposit_swap_transactions_purpose" CHECK ("deposit_swap_transactions"."purpose" IN ('gas', 'approve', 'swap', 'deliver', 'refund')),
	CONSTRAINT "deposit_swap_transactions_status" CHECK ("deposit_swap_transactions"."status" IN ('pending', 'confirmed', 'failed', 'dropped') AND ("deposit_swap_transactions"."status" = 'pending') = ("deposit_swap_transactions"."ended_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_swap_fk" FOREIGN KEY ("tenant_id","swap_id") REFERENCES "public"."deposit_swaps"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_swap_fk" FOREIGN KEY ("tenant_id","swap_id") REFERENCES "public"."deposit_swaps"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deposit_swap_runs_due_idx" ON "deposit_swap_runs" USING btree ("next_step_at") WHERE "deposit_swap_runs"."next_step_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "deposit_swap_transactions_swap_idx" ON "deposit_swap_transactions" USING btree ("swap_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deposit_swap_transactions_pending" ON "deposit_swap_transactions" USING btree ("swap_id") WHERE "deposit_swap_transactions"."status" = 'pending';