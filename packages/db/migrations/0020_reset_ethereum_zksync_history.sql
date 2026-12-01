-- Fixes in the EVM history found by the reconciliation (ADR 0017, block 4d), read again by the worker:
--  * Ethereum: a transaction took the fee of another one the wallet sent in the same block (found
--    later by the nonce scan), so that fee was counted twice;
--  * zkSync Era: deposits from L1 are minted (Mint event, not Transfer) and were missing, and the
--    fee of failed transactions was missing;
--  * Solana: transactions older than late 2021 have no owner in their token balances, so tokens
--    received then were missing.
DELETE FROM wallet_movements WHERE chain_id IN ('eip155:1', 'eip155:324', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id IN ('eip155:1', 'eip155:324', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id IN ('eip155:1', 'eip155:324', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
