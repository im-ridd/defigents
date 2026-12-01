-- Steem/Hive history rebuilt (ADR 0017): witness rewards are now one running total per day instead
-- of one row every few minutes. The history is derived data: dropping it lets the worker read it
-- again from the nodes with the new grouping. Runs as the owner (RLS does not apply to it).
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
