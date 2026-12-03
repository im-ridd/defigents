-- Native staking (block 1b-6, ADR 0026): staked coins count in the balances of Solana (stake
-- accounts) and TON (nominator pools), so moving coins into or out of them moves nothing; Tron
-- tells staking and claimed voting rewards apart. The histories of these chains are read again by
-- the worker (ADR 0017).
DELETE FROM wallet_movements
 WHERE chain_id IN ('tron:728126428', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'ton:-239');
--> statement-breakpoint
DELETE FROM wallet_transactions
 WHERE chain_id IN ('tron:728126428', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'ton:-239');
--> statement-breakpoint
DELETE FROM history_sync
 WHERE chain_id IN ('tron:728126428', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'ton:-239');
