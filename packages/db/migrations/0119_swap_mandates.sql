ALTER TABLE "trade_mandates" DROP CONSTRAINT "trade_mandates_markets";--> statement-breakpoint
ALTER TABLE "trade_mandates" DROP CONSTRAINT "trade_mandates_sides";--> statement-breakpoint
ALTER TABLE "trade_mandates" DROP CONSTRAINT "trade_mandates_notional";--> statement-breakpoint
ALTER TABLE "trade_mandates" DROP CONSTRAINT "trade_mandates_leverage";--> statement-breakpoint
ALTER TABLE "trade_mandates" DROP CONSTRAINT "trade_mandates_kind";--> statement-breakpoint
ALTER TABLE "venue_signatures" DROP CONSTRAINT "venue_signatures_purpose";--> statement-breakpoint
ALTER TABLE "trade_mandates" ALTER COLUMN "markets" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ALTER COLUMN "sides" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ALTER COLUMN "max_order_notional" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ALTER COLUMN "max_total_notional" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ALTER COLUMN "max_leverage" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD COLUMN "sell_asset" text;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD COLUMN "buy_asset" text;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD COLUMN "max_sell" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD COLUMN "min_buy" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "venue_signatures" ADD COLUMN "amount" numeric(78, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD CONSTRAINT "trade_mandates_orders" CHECK ("trade_mandates"."kind" <> 'orders' OR (
        jsonb_typeof("trade_mandates"."markets") = 'array' AND jsonb_array_length("trade_mandates"."markets") > 0
        AND cardinality("trade_mandates"."sides") BETWEEN 1 AND 2 AND "trade_mandates"."sides" <@ ARRAY['buy', 'sell']::text[]
        AND "trade_mandates"."max_order_notional" > 0 AND "trade_mandates"."max_total_notional" >= "trade_mandates"."max_order_notional"
        AND "trade_mandates"."max_leverage" BETWEEN 1 AND 100
        AND "trade_mandates"."sell_asset" IS NULL AND "trade_mandates"."buy_asset" IS NULL AND "trade_mandates"."max_sell" IS NULL AND "trade_mandates"."min_buy" IS NULL));--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD CONSTRAINT "trade_mandates_swap" CHECK ("trade_mandates"."kind" <> 'swap' OR (
        "trade_mandates"."network" = 'mainnet' AND "trade_mandates"."sell_asset" IS NOT NULL AND "trade_mandates"."buy_asset" IS NOT NULL
        AND "trade_mandates"."sell_asset" <> "trade_mandates"."buy_asset" AND "trade_mandates"."max_sell" > 0 AND "trade_mandates"."min_buy" >= 0
        AND "trade_mandates"."markets" IS NULL AND "trade_mandates"."sides" IS NULL AND "trade_mandates"."max_order_notional" IS NULL
        AND "trade_mandates"."max_total_notional" IS NULL AND "trade_mandates"."max_leverage" IS NULL AND NOT "trade_mandates"."cross_margin"));--> statement-breakpoint
ALTER TABLE "trade_mandates" ADD CONSTRAINT "trade_mandates_kind" CHECK ("trade_mandates"."kind" IN ('orders', 'swap'));--> statement-breakpoint
ALTER TABLE "venue_signatures" ADD CONSTRAINT "venue_signatures_purpose" CHECK ("venue_signatures"."purpose" IN ('venue-order', 'venue-cancel', 'venue-agent', 'venue-withdraw', 'venue-deposit', 'venue-transfer', 'swap', 'approve'));