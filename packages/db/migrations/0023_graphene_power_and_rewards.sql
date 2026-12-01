-- Steem/Hive (Fase 3, block 3a): the power is a separate asset in exact VESTS, unclaimed rewards
-- count in the balances, and the history records every operation that moves the account's coins
-- (rewards as daily totals, power up/down, internal market, conversions, account fees).
-- Old history rows are derived data, read again by the worker.
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
-- Snapshots taken before the split counted the power inside the native coin: they would not add
-- up with the new history. They go; the value before the next snapshot is rebuilt from the history.
DELETE FROM balance_snapshots WHERE asset_id LIKE 'steem:%' OR asset_id LIKE 'hive:%';
--> statement-breakpoint
UPDATE balance_snapshot_runs
   SET covered = array_remove(array_remove(covered, 'steem:00000000000000000000000000000000'), 'hive:beeab0de000000000000000000000000')
 WHERE covered && ARRAY['steem:00000000000000000000000000000000', 'hive:beeab0de000000000000000000000000']::text[];
