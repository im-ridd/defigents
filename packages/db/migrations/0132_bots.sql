CREATE TABLE "bot_equity" (
	"tenant_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"equity" numeric(38, 18) NOT NULL,
	CONSTRAINT "bot_equity_pkey" PRIMARY KEY("bot_id","at")
);
--> statement-breakpoint
CREATE TABLE "bot_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bot_events_kind" CHECK ("bot_events"."kind" IN ('started', 'stopped', 'opened', 'closed', 'blocked', 'refused', 'unfilled', 'missed', 'error'))
);
--> statement-breakpoint
CREATE TABLE "bot_state" (
	"bot_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"state" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bot_trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL,
	"side" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	"entry_price" numeric(38, 18) NOT NULL,
	"exit_price" numeric(38, 18) NOT NULL,
	"gross" numeric(38, 18) NOT NULL,
	"fees" numeric(38, 18) NOT NULL,
	"funding" numeric(38, 18) NOT NULL,
	"net" numeric(38, 18) NOT NULL,
	"reason" text NOT NULL,
	"phase" text NOT NULL,
	CONSTRAINT "bot_trades_side" CHECK ("bot_trades"."side" IN ('long', 'short')),
	CONSTRAINT "bot_trades_size" CHECK ("bot_trades"."size" > 0)
);
--> statement-breakpoint
CREATE TABLE "bots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"strategy" text NOT NULL,
	"version" integer NOT NULL,
	"market" text NOT NULL,
	"params" jsonb NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	CONSTRAINT "bots_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "bots_mode" CHECK ("bots"."mode" IN ('paper', 'live')),
	CONSTRAINT "bots_status" CHECK ("bots"."status" IN ('running', 'paused', 'stopped')),
	CONSTRAINT "bots_stopped_at" CHECK (("bots"."status" = 'stopped') = ("bots"."stopped_at" IS NOT NULL)),
	CONSTRAINT "bots_version" CHECK ("bots"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "bot_equity" ADD CONSTRAINT "bot_equity_bot_fk" FOREIGN KEY ("tenant_id","bot_id") REFERENCES "public"."bots"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_events" ADD CONSTRAINT "bot_events_bot_fk" FOREIGN KEY ("tenant_id","bot_id") REFERENCES "public"."bots"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_state" ADD CONSTRAINT "bot_state_bot_fk" FOREIGN KEY ("tenant_id","bot_id") REFERENCES "public"."bots"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_trades" ADD CONSTRAINT "bot_trades_bot_fk" FOREIGN KEY ("tenant_id","bot_id") REFERENCES "public"."bots"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bots" ADD CONSTRAINT "bots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bots" ADD CONSTRAINT "bots_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_equity_tenant_idx" ON "bot_equity" USING btree ("tenant_id","bot_id","at");--> statement-breakpoint
CREATE INDEX "bot_events_bot_idx" ON "bot_events" USING btree ("tenant_id","bot_id","at");--> statement-breakpoint
CREATE INDEX "bot_state_tenant_idx" ON "bot_state" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "bot_trades_bot_idx" ON "bot_trades" USING btree ("tenant_id","bot_id","closed_at");--> statement-breakpoint
CREATE INDEX "bots_tenant_idx" ON "bots" USING btree ("tenant_id","managed_wallet_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bots_wallet_active_idx" ON "bots" USING btree ("managed_wallet_id") WHERE "bots"."status" <> 'stopped';