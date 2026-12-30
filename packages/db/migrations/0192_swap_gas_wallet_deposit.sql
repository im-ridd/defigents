ALTER TABLE "deposit_swap_transactions" DROP CONSTRAINT "deposit_swap_transactions_purpose";--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" DROP CONSTRAINT "swap_ticket_signatures_purpose";--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "from_gas_wallet" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_purpose" CHECK ("deposit_swap_transactions"."purpose" IN ('fund', 'gas', 'approve', 'swap', 'deliver', 'fee', 'refund'));--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" ADD CONSTRAINT "swap_ticket_signatures_purpose" CHECK ("swap_ticket_signatures"."purpose" IN ('swap', 'approve', 'deliver', 'refund', 'fee', 'gas', 'fund'));