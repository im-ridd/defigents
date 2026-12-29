CREATE TABLE "swap_provider_choices" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "swap_provider_choices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"provider" text NOT NULL,
	"enabled" boolean NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_provider_choices_provider" CHECK ("swap_provider_choices"."provider" ~ '^[a-z0-9-]{1,64}$')
);
--> statement-breakpoint
CREATE INDEX "swap_provider_choices_newest_idx" ON "swap_provider_choices" USING btree ("provider","id" DESC NULLS LAST);