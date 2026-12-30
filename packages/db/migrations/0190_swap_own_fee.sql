CREATE TABLE "swap_fee_wallets" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_fee_wallets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"family" text NOT NULL,
	"address" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_fee_wallets_address" CHECK (("swap_fee_wallets"."family" = 'eip155' AND "swap_fee_wallets"."address" ~ '^0x[0-9a-fA-F]{40}$')
          OR ("swap_fee_wallets"."family" = 'solana' AND "swap_fee_wallets"."address" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'))
);
--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" DROP CONSTRAINT "deposit_swap_transactions_purpose";--> statement-breakpoint
ALTER TABLE "swap_tickets" DROP CONSTRAINT "swap_tickets_no_fee";--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "gas_kept" numeric(78, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "fee_kept" numeric(78, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD COLUMN "kept_to" text;--> statement-breakpoint
CREATE INDEX "swap_fee_wallets_newest_idx" ON "swap_fee_wallets" USING btree ("family","id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_no_fee" CHECK ("deposit_swap_runs"."fee_kept" = 0);--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_kept" CHECK ("deposit_swap_runs"."gas_kept" >= 0 AND ("deposit_swap_runs"."gas_kept" + "deposit_swap_runs"."fee_kept" > 0) = ("deposit_swap_runs"."kept_to" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "deposit_swap_transactions" ADD CONSTRAINT "deposit_swap_transactions_purpose" CHECK ("deposit_swap_transactions"."purpose" IN ('gas', 'approve', 'swap', 'deliver', 'fee', 'refund'));--> statement-breakpoint
ALTER TABLE "swap_tickets" ADD CONSTRAINT "swap_tickets_fee" CHECK ("swap_tickets"."fee_bps" BETWEEN 0 AND 1000 AND ("swap_tickets"."fee_bps" > 0) = ("swap_tickets"."fee_to" IS NOT NULL));