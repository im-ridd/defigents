ALTER TABLE "alerts" DROP CONSTRAINT "alerts_category";--> statement-breakpoint
ALTER TABLE "telegram_links" DROP CONSTRAINT "telegram_links_muted";--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_category" CHECK ("alerts"."category" IN ('agents', 'paper', 'operator'));--> statement-breakpoint
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_muted" CHECK ("telegram_links"."muted" <@ ARRAY['agents', 'paper', 'operator']::text[]);