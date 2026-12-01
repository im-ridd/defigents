-- Steem/Hive history rebuilt again (ADR 0017): rewards claimed several times a day (auto-claim tools)
-- are now one running total per day, like witness rewards (0017). Derived data, read again by the worker.
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
