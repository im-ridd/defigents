-- Solana: counting old token balances (no owner field, before late 2021) through the wallet's known
-- token accounts made the reconciliation worse (temporary accounts of that era are unknown, so one
-- side of many moves was counted). Those transactions now leave tokens out and are marked
-- incomplete (ADR 0017). Read again by the worker.
DELETE FROM wallet_movements WHERE chain_id = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
