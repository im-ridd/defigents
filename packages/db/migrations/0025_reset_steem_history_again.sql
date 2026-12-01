-- Steem power ups: ratio points from power downs of at least 10 STEEM only (tiny ones are skewed by
-- rounding: 12% off on real data), searched within 200 blocks. Read again by the worker (ADR 0017).
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%';
