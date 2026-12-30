CREATE TABLE "swap_referral_earnings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_referral_earnings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"swap_id" uuid NOT NULL,
	"referrer_id" uuid NOT NULL,
	"kept_usd" numeric(20, 6) NOT NULL,
	"share_bps" smallint NOT NULL,
	"owed_usd" numeric(20, 6) GENERATED ALWAYS AS (trunc(kept_usd * share_bps / 10000, 6)) STORED NOT NULL,
	"booked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_referral_earnings_swap_id_unique" UNIQUE("swap_id"),
	CONSTRAINT "swap_referral_earnings_values" CHECK ("swap_referral_earnings"."kept_usd" >= 0 AND "swap_referral_earnings"."share_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "swap_referral_payments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_referral_payments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"referrer_id" uuid NOT NULL,
	"usd" numeric(20, 6) NOT NULL,
	"address" text NOT NULL,
	"transaction" text NOT NULL,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_referral_payments_once" UNIQUE("referrer_id","transaction"),
	CONSTRAINT "swap_referral_payments_values" CHECK ("swap_referral_payments"."usd" > 0 AND "swap_referral_payments"."transaction" ~ '^[0-9A-Za-z]{32,100}$')
);
--> statement-breakpoint
CREATE TABLE "swap_referral_shares" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_referral_shares_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"share_bps" integer NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_referral_shares_range" CHECK ("swap_referral_shares"."share_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "swap_referrals" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"referrer_id" uuid NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_swap_at" timestamp with time zone,
	CONSTRAINT "swap_referrals_not_self" CHECK ("swap_referrals"."user_id" <> "swap_referrals"."referrer_id")
);
--> statement-breakpoint
CREATE TABLE "swap_referrers" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"payout_address" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_referrers_code_unique" UNIQUE("code"),
	CONSTRAINT "swap_referrers_code" CHECK ("swap_referrers"."code" ~ '^[a-z2-9]{8}$'),
	CONSTRAINT "swap_referrers_address" CHECK ("swap_referrers"."payout_address" ~ '^[0-9A-Za-z]{32,44}$')
);
--> statement-breakpoint
ALTER TABLE "swap_referral_earnings" ADD CONSTRAINT "swap_referral_earnings_referrer_id_swap_referrers_user_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."swap_referrers"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_referral_payments" ADD CONSTRAINT "swap_referral_payments_referrer_id_swap_referrers_user_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."swap_referrers"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_referrals" ADD CONSTRAINT "swap_referrals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_referrals" ADD CONSTRAINT "swap_referrals_referrer_id_swap_referrers_user_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."swap_referrers"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_referrers" ADD CONSTRAINT "swap_referrers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "swap_referral_earnings_referrer_idx" ON "swap_referral_earnings" USING btree ("referrer_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "swap_referral_payments_referrer_idx" ON "swap_referral_payments" USING btree ("referrer_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "swap_referrals_referrer_idx" ON "swap_referrals" USING btree ("referrer_id");