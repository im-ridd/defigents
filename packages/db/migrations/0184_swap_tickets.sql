CREATE TABLE "swap_deposit_phrase" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"dek" text NOT NULL,
	"secret" text NOT NULL,
	"last_index" integer DEFAULT 0 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_deposit_phrase_single_row" CHECK ("swap_deposit_phrase"."id")
);
--> statement-breakpoint
CREATE TABLE "swap_ticket_signatures" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_ticket_signatures_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"ticket_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"amount" numeric(78, 0) NOT NULL,
	"gas_value" numeric(38, 18) DEFAULT '0' NOT NULL,
	"slot" text NOT NULL,
	"hash" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_ticket_signatures_purpose" CHECK ("swap_ticket_signatures"."purpose" IN ('swap', 'approve', 'deliver', 'refund', 'fee', 'gas'))
);
--> statement-breakpoint
CREATE TABLE "swap_tickets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key_index" integer NOT NULL,
	"chain" text NOT NULL,
	"sell_asset" text NOT NULL,
	"buy_asset" text NOT NULL,
	"sell_amount" numeric(78, 0) NOT NULL,
	"min_buy" numeric(78, 0) NOT NULL,
	"recipient" text NOT NULL,
	"refund_to" text NOT NULL,
	"fee_bps" integer NOT NULL,
	"fee_to" text,
	"deposit_address" text NOT NULL,
	"value" numeric(38, 18) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_tickets_key" UNIQUE("key_index"),
	CONSTRAINT "swap_tickets_amounts" CHECK ("swap_tickets"."key_index" > 0 AND "swap_tickets"."sell_amount" > 0 AND "swap_tickets"."min_buy" > 0 AND "swap_tickets"."value" > 0),
	CONSTRAINT "swap_tickets_pair" CHECK ("swap_tickets"."sell_asset" <> "swap_tickets"."buy_asset"),
	CONSTRAINT "swap_tickets_no_fee" CHECK ("swap_tickets"."fee_bps" = 0 AND "swap_tickets"."fee_to" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "swap_ticket_signatures" ADD CONSTRAINT "swap_ticket_signatures_ticket_id_swap_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."swap_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_tickets" ADD CONSTRAINT "swap_tickets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "swap_ticket_signatures_ticket_idx" ON "swap_ticket_signatures" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "swap_ticket_signatures_recent_idx" ON "swap_ticket_signatures" USING btree ("signed_at");