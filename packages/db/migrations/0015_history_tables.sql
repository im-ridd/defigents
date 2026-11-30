CREATE TABLE "history_sync" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" text NOT NULL,
	"source" text NOT NULL,
	"state" text NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "history_sync_wallet_id_chain_id_pk" PRIMARY KEY("wallet_id","chain_id")
);
--> statement-breakpoint
CREATE TABLE "wallet_movements" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" text NOT NULL,
	"hash" text NOT NULL,
	"asset_id" text NOT NULL,
	"delta" numeric(78, 0) NOT NULL,
	CONSTRAINT "wallet_movements_wallet_id_chain_id_hash_asset_id_pk" PRIMARY KEY("wallet_id","chain_id","hash","asset_id")
);
--> statement-breakpoint
CREATE TABLE "wallet_transactions" (
	"tenant_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" text NOT NULL,
	"hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"kind" text NOT NULL,
	"fee" numeric(78, 0),
	"fee_asset_id" text NOT NULL,
	"counterparty" text,
	"complete" boolean NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_transactions_wallet_id_chain_id_hash_pk" PRIMARY KEY("wallet_id","chain_id","hash")
);
--> statement-breakpoint
ALTER TABLE "history_sync" ADD CONSTRAINT "history_sync_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history_sync" ADD CONSTRAINT "history_sync_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history_sync" ADD CONSTRAINT "history_sync_chain_id_chains_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chains"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_movements" ADD CONSTRAINT "wallet_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_movements" ADD CONSTRAINT "wallet_movements_wallet_id_chain_id_hash_wallet_transactions_wallet_id_chain_id_hash_fk" FOREIGN KEY ("wallet_id","chain_id","hash") REFERENCES "public"."wallet_transactions"("wallet_id","chain_id","hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_chain_id_chains_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chains"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "history_sync_tenant_idx" ON "history_sync" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "wallet_movements_tenant_asset_idx" ON "wallet_movements" USING btree ("tenant_id","asset_id");--> statement-breakpoint
CREATE INDEX "wallet_transactions_tenant_ts_idx" ON "wallet_transactions" USING btree ("tenant_id","ts");--> statement-breakpoint
CREATE INDEX "wallet_transactions_wallet_ts_idx" ON "wallet_transactions" USING btree ("wallet_id","ts");