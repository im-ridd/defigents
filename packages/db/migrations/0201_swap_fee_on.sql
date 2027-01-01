CREATE TABLE "swap_fee_accounts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_fee_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"address" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_fee_accounts_address" CHECK ("swap_fee_accounts"."address" ~ '^0x[0-9a-f]{40}$' AND "swap_fee_accounts"."address" !~ '^0x0{40}$')
);
--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" DROP CONSTRAINT "deposit_swap_runs_no_fee";--> statement-breakpoint
ALTER TABLE "deposit_swaps" DROP CONSTRAINT "deposit_swaps_no_fee";--> statement-breakpoint
ALTER TABLE "deposit_swap_runs" ADD CONSTRAINT "deposit_swap_runs_fee" CHECK ("deposit_swap_runs"."fee_kept" >= 0);--> statement-breakpoint
ALTER TABLE "deposit_swaps" ADD CONSTRAINT "deposit_swaps_fee" CHECK ("deposit_swaps"."app_fee_bps" BETWEEN 0 AND 1000);