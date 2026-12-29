CREATE TABLE "swap_coins" (
	"asset" text PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"decimals" smallint NOT NULL,
	"network" text NOT NULL,
	"logo_url" text,
	"names" jsonb NOT NULL,
	"offered_by" text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_coins_values" CHECK (length("swap_coins"."asset") BETWEEN 3 AND 200 AND length("swap_coins"."symbol") BETWEEN 1 AND 20
          AND "swap_coins"."decimals" BETWEEN 0 AND 36 AND length("swap_coins"."network") BETWEEN 1 AND 40
          AND ("swap_coins"."logo_url" IS NULL OR ("swap_coins"."logo_url" LIKE 'https://%' AND length("swap_coins"."logo_url") <= 500))
          AND jsonb_typeof("swap_coins"."names") = 'object')
);
