CREATE TABLE "trade_mandates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"kind" text DEFAULT 'orders' NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"markets" jsonb NOT NULL,
	"sides" text[] NOT NULL,
	"max_order_notional" numeric(38, 18) NOT NULL,
	"max_total_notional" numeric(38, 18) NOT NULL,
	"max_leverage" integer NOT NULL,
	"cross_margin" boolean DEFAULT false NOT NULL,
	"reduce_only" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "trade_mandates_kind" CHECK ("trade_mandates"."kind" IN ('orders')),
	CONSTRAINT "trade_mandates_network" CHECK ("trade_mandates"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "trade_mandates_markets" CHECK (jsonb_typeof("trade_mandates"."markets") = 'array' AND jsonb_array_length("trade_mandates"."markets") > 0),
	CONSTRAINT "trade_mandates_sides" CHECK (cardinality("trade_mandates"."sides") BETWEEN 1 AND 2 AND "trade_mandates"."sides" <@ ARRAY['buy', 'sell']::text[]),
	CONSTRAINT "trade_mandates_notional" CHECK ("trade_mandates"."max_order_notional" > 0 AND "trade_mandates"."max_total_notional" >= "trade_mandates"."max_order_notional"),
	CONSTRAINT "trade_mandates_leverage" CHECK ("trade_mandates"."max_leverage" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "venue_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"address" text NOT NULL,
	"dek" text NOT NULL,
	"secret" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaced_at" timestamp with time zone,
	CONSTRAINT "venue_keys_network" CHECK ("venue_keys"."network" IN ('mainnet', 'testnet')),
	CONSTRAINT "venue_keys_state" CHECK ("venue_keys"."state" IN ('active', 'replaced'))
);
--> statement-breakpoint
CREATE TABLE "venue_nonces" (
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"signer" text NOT NULL,
	"last_nonce" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_nonces_pkey" PRIMARY KEY("venue","network","signer")
);
--> statement-breakpoint
CREATE TABLE "venue_signatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"network" text NOT NULL,
	"purpose" text NOT NULL,
	"mandate_id" uuid,
	"opening" integer DEFAULT 0 NOT NULL,
	"notional" numeric(38, 18) DEFAULT '0' NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_signatures_purpose" CHECK ("venue_signatures"."purpose" IN ('venue-order', 'venue-cancel', 'venue-agent', 'venue-withdraw', 'venue-deposit'))
);
--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD CONSTRAINT "trade_mandates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD CONSTRAINT "trade_mandates_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_keys" ADD CONSTRAINT "venue_keys_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_signatures" ADD CONSTRAINT "venue_signatures_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_mandates_wallet_idx" ON "trade_mandates" USING btree ("tenant_id","managed_wallet_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_keys_address_idx" ON "venue_keys" USING btree ("address");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_keys_active_idx" ON "venue_keys" USING btree ("tenant_id","managed_wallet_id","venue","network") WHERE "venue_keys"."state" = 'active';--> statement-breakpoint
CREATE INDEX "venue_signatures_wallet_idx" ON "venue_signatures" USING btree ("tenant_id","managed_wallet_id","signed_at");--> statement-breakpoint
CREATE INDEX "venue_signatures_mandate_idx" ON "venue_signatures" USING btree ("mandate_id") WHERE "venue_signatures"."mandate_id" IS NOT NULL;