CREATE TABLE "agent_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"managed_wallet_id" uuid NOT NULL,
	"kind" text DEFAULT 'transfer' NOT NULL,
	"chain_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"amount" numeric(78, 0),
	"destination" text NOT NULL,
	"fee" numeric(78, 0),
	"status" text DEFAULT 'preparing' NOT NULL,
	"tx_hash" text,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_operations_kind" CHECK ("agent_operations"."kind" IN ('transfer')),
	CONSTRAINT "agent_operations_status" CHECK ("agent_operations"."status" IN ('preparing', 'sent', 'confirmed', 'failed', 'dropped')),
	CONSTRAINT "agent_operations_sent" CHECK ("agent_operations"."status" IN ('preparing', 'failed') OR "agent_operations"."tx_hash" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "agent_operations" ADD CONSTRAINT "agent_operations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_operations" ADD CONSTRAINT "agent_operations_wallet_fk" FOREIGN KEY ("tenant_id","managed_wallet_id") REFERENCES "public"."managed_wallets"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_operations_tenant_idx" ON "agent_operations" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_operations_preparing_idx" ON "agent_operations" USING btree ("managed_wallet_id") WHERE "agent_operations"."status" = 'preparing';