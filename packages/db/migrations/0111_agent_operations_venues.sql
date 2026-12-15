ALTER TABLE "agent_operations" DROP CONSTRAINT "agent_operations_kind";--> statement-breakpoint
ALTER TABLE "agent_operations" DROP CONSTRAINT "agent_operations_sent";--> statement-breakpoint
ALTER TABLE "agent_operations" ADD CONSTRAINT "agent_operations_kind" CHECK ("agent_operations"."kind" IN ('transfer', 'venue-deposit', 'venue-withdraw'));--> statement-breakpoint
ALTER TABLE "agent_operations" ADD CONSTRAINT "agent_operations_sent" CHECK ("agent_operations"."status" IN ('preparing', 'failed') OR "agent_operations"."tx_hash" IS NOT NULL OR "agent_operations"."kind" = 'venue-withdraw');