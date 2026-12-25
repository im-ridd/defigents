ALTER TABLE "venue_keys" DROP CONSTRAINT "venue_keys_state";--> statement-breakpoint
CREATE UNIQUE INDEX "venue_keys_pending_idx" ON "venue_keys" USING btree ("tenant_id","managed_wallet_id","venue","network") WHERE "venue_keys"."state" = 'pending';--> statement-breakpoint
ALTER TABLE "venue_keys" ADD CONSTRAINT "venue_keys_state" CHECK ("venue_keys"."state" IN ('pending', 'active', 'replaced'));