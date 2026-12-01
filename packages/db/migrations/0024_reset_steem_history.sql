-- Steem power ups before the wallet's first power down were estimated with a later ratio (about
-- 51,000 VESTS too few on real data). They now take the ratio of any power down a few blocks away;
-- the Steem history is read again by the worker (ADR 0017).
DELETE FROM wallet_movements WHERE chain_id LIKE 'steem:%';
--> statement-breakpoint
DELETE FROM wallet_transactions WHERE chain_id LIKE 'steem:%';
--> statement-breakpoint
DELETE FROM history_sync WHERE chain_id LIKE 'steem:%';
