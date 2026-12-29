CREATE TABLE "trade_idea_choices" (
	"user_id" uuid NOT NULL,
	"idea_id" uuid NOT NULL,
	"choice" text NOT NULL,
	"price" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_idea_choices_pkey" PRIMARY KEY("user_id","idea_id"),
	CONSTRAINT "trade_idea_choices_values" CHECK ("trade_idea_choices"."choice" IN ('take', 'pass') AND "trade_idea_choices"."price" > 0)
);
--> statement-breakpoint
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_category";--> statement-breakpoint
ALTER TABLE "telegram_links" DROP CONSTRAINT "telegram_links_muted";--> statement-breakpoint
ALTER TABLE "trade_idea_choices" ADD CONSTRAINT "trade_idea_choices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_idea_choices" ADD CONSTRAINT "trade_idea_choices_idea_id_trade_ideas_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."trade_ideas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_category" CHECK ("alerts"."category" IN ('agents', 'swap', 'paper', 'ideas', 'operator'));--> statement-breakpoint
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_muted" CHECK ("telegram_links"."muted" <@ ARRAY['agents', 'swap', 'paper', 'ideas', 'operator']::text[]);