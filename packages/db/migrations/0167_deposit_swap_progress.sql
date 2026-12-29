CREATE TABLE "deposit_swap_progress" (
	"swap_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"stage" text DEFAULT 'waiting' NOT NULL,
	"received" numeric(78, 0),
	"refunded" numeric(78, 0),
	"delivered" numeric(78, 0),
	"deposit_tx" text,
	"payout_tx" text,
	"refund_tx" text,
	"trouble" text,
	"seen_at" timestamp with time zone,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"next_look_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "deposit_swap_progress_stage" CHECK ("deposit_swap_progress"."stage" IN ('waiting', 'incomplete', 'received', 'swapping', 'refunding', 'delivered', 'refunded', 'failed', 'expired'))
);
--> statement-breakpoint
CREATE TABLE "swap_fee_choices" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_fee_choices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"keep_bps" integer NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_fee_choices_range" CHECK ("swap_fee_choices"."keep_bps" BETWEEN 0 AND 200)
);
--> statement-breakpoint
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_category";--> statement-breakpoint
ALTER TABLE "telegram_links" DROP CONSTRAINT "telegram_links_muted";--> statement-breakpoint
ALTER TABLE "deposit_swaps" ADD CONSTRAINT "deposit_swaps_tenant_id_id" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "deposit_swap_progress" ADD CONSTRAINT "deposit_swap_progress_swap_fk" FOREIGN KEY ("tenant_id","swap_id") REFERENCES "public"."deposit_swaps"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deposit_swap_progress_due_idx" ON "deposit_swap_progress" USING btree ("next_look_at") WHERE "deposit_swap_progress"."next_look_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_category" CHECK ("alerts"."category" IN ('agents', 'swap', 'paper', 'operator'));--> statement-breakpoint
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_muted" CHECK ("telegram_links"."muted" <@ ARRAY['agents', 'swap', 'paper', 'operator']::text[]);