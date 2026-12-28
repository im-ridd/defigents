CREATE TABLE "deposit_swaps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"sell_asset" text NOT NULL,
	"buy_asset" text NOT NULL,
	"sell_amount" numeric(78, 0) NOT NULL,
	"expected_buy" numeric(78, 0) NOT NULL,
	"min_buy" numeric(78, 0) NOT NULL,
	"app_fee_bps" integer DEFAULT 0 NOT NULL,
	"seconds" integer,
	"recipient" text NOT NULL,
	"refund_to" text NOT NULL,
	"deposit_address" text NOT NULL,
	"deposit_before" timestamp with time zone NOT NULL,
	"reference" text NOT NULL,
	"proof" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deposit_swaps_amounts" CHECK ("deposit_swaps"."sell_amount" > 0 AND "deposit_swaps"."min_buy" > 0 AND "deposit_swaps"."expected_buy" >= "deposit_swaps"."min_buy"),
	CONSTRAINT "deposit_swaps_no_fee" CHECK ("deposit_swaps"."app_fee_bps" = 0),
	CONSTRAINT "deposit_swaps_pair" CHECK ("deposit_swaps"."sell_asset" <> "deposit_swaps"."buy_asset")
);
--> statement-breakpoint
ALTER TABLE "deposit_swaps" ADD CONSTRAINT "deposit_swaps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_swaps" ADD CONSTRAINT "deposit_swaps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deposit_swaps_recent_idx" ON "deposit_swaps" USING btree ("tenant_id","created_at");