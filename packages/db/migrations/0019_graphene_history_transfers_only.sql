-- Steem/Hive activity keeps only transfers between accounts (ADR 0017): rewards, power up/down,
-- conversions and market fills leave the history (they belong to a later earn/staking view).
-- Derived data, read again by the worker (Hive with the node-side filter).
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
