-- The Cronos explorer pages the internal calls of a transaction (20 unless asked for more): coins
-- paid out late in a long call tree (a lending borrow) were missed. The Cronos histories are read
-- again by the worker (ADR 0030).
DELETE FROM wallet_movements WHERE chain_id = 'eip155:25';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id = 'eip155:25';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id = 'eip155:25';
