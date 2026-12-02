CREATE TABLE "protocols" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category" text,
	"tvl_usd" numeric,
	"tvl_change_7d" numeric,
	"listed_at" timestamp with time zone,
	"audits" integer,
	"url" text,
	"last_hack_at" timestamp with time zone,
	"last_hack_lost_usd" numeric,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "protocol_preferences" (
	"tenant_id" uuid NOT NULL,
	"protocol" text NOT NULL,
	"choice" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "protocol_preferences_tenant_id_protocol_pk" PRIMARY KEY("tenant_id","protocol")
);
--> statement-breakpoint
ALTER TABLE "yield_pools" ADD COLUMN "pool_meta" text;--> statement-breakpoint
ALTER TABLE "protocol_preferences" ADD CONSTRAINT "protocol_preferences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;