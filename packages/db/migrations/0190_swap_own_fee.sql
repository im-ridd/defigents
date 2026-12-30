ALTER TABLE "deposit_swap_transactions" DROP CONSTRAINT "deposit_swap_transactions_purpose";--> statement-breakpoint
ALTER TABLE "swap_tickets" DROP CONSTRAINT "swap_tickets_no_fee";--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "gas_kept" numeric(78, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "fee_kept" numeric(78, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "kept_to" text;--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_no_fee" CHECK ("deposit_swap_runs"."fee_kept" = 0);--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_kept" CHECK ("deposit_swap_runs"."gas_kept" >= 0 AND ("deposit_swap_runs"."gas_kept" + "deposit_swap_runs"."fee_kept" > 0) = ("deposit_swap_runs"."kept_to" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_purpose" CHECK ("deposit_swap_transactions"."purpose" IN ('gas', 'approve', 'swap', 'deliver', 'fee', 'refund'));--> statement-breakpoint
ALTER TABLE "swap_tickets" ADD CONSTRAINT "swap_tickets_fee" CHECK ("swap_tickets"."fee_bps" BETWEEN 0 AND 1000 AND ("swap_tickets"."fee_bps" > 0) = ("swap_tickets"."fee_to" IS NOT NULL));