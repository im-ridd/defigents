CREATE TABLE "deposit_swap_hitches" (
	"tenant_id" uuid NOT NULL,
	"swap_id" uuid NOT NULL,
	"step" text NOT NULL,
	"reason" text NOT NULL,
	"message" text NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "deposit_swap_hitches_swap_id_step_reason_pk" PRIMARY KEY("swap_id","step","reason")
);
--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD COLUMN "paid" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD COLUMN "paid_usd" numeric(30, 12);--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD COLUMN "amount_usd" numeric(30, 12);--> statement-breakpoint
ALTER TABLE "deposit_swap_hitches" ADD CONSTRAINT "deposit_swap_hitches_swap_fk" FOREIGN KEY ("tenant_id","swap_id") REFERENCES "public"."deposit_swaps"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_paid" CHECK ("deposit_swap_transactions"."paid" IS NULL OR ("deposit_swap_transactions"."paid" >= 0 AND "deposit_swap_transactions"."status" IN ('confirmed', 'failed')));