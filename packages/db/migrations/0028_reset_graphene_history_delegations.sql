-- Payouts of delegation services (cur8: sender plus memo) become daily `delegation` rewards instead
-- of plain transfers (Fase 3, block 3d). Memos are not stored, so the Steem and Hive histories are
-- read again by the worker (ADR 0017).
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%' OR chain_id LIKE 'hive:%';
