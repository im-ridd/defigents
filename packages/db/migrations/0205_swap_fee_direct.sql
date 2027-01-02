ALTER TABLE "deposit_swap_runs" DROP CONSTRAINT "deposit_swap_runs_fee";--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" DROP CONSTRAINT "deposit_swap_transactions_purpose";--> statement-breakpoint
ALTER TABLE "swap_fee_accounts" DROP CONSTRAINT "swap_fee_accounts_address";--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" DROP CONSTRAINT "swap_ticket_signatures_purpose";--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "fee_to" text;--> statement-breakpoint
ALTER TABLE "swap_tickets" ADD COLUMN "repay_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_fee" CHECK ("deposit_swap_runs"."fee_kept" >= 0 AND ("deposit_swap_runs"."fee_to" IS NULL OR "deposit_swap_runs"."fee_kept" > 0));--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_purpose" CHECK ("deposit_swap_transactions"."purpose" IN ('fund', 'account', 'gas', 'approve', 'swap', 'deliver', 'fee', 'repay', 'refund', 'sweep'));--> statement-breakpoint
ALTER TABLE "swap_fee_accounts" ADD CONSTRAINT "swap_fee_accounts_address" CHECK (("swap_fee_accounts"."address" ~ '^0x[0-9a-f]{40}$' AND "swap_fee_accounts"."address" !~ '^0x0{40}$')
          OR "swap_fee_accounts"."address" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$');--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" ADD CONSTRAINT "swap_ticket_signatures_purpose" CHECK ("swap_ticket_signatures"."purpose" IN ('swap', 'approve', 'deliver', 'refund', 'fee', 'repay', 'gas', 'fund', 'sweep', 'account'));--> statement-breakpoint
ALTER TABLE "swap_tickets" ADD CONSTRAINT "swap_tickets_repay" CHECK ("swap_tickets"."repay_bps" >= 0 AND "swap_tickets"."fee_bps" + "swap_tickets"."repay_bps" <= 1000);