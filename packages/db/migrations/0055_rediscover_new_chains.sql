-- New chains in families the app already reads (Cronos in EVM, ADR 0030; Litecoin in bip122, ADR
-- 0029): wallets added before them look for them at their next snapshot instead of waiting for the
-- daily discovery (ADR 0008).
UPDATE wallets SET chains_checked_at = NULL WHERE namespace IN ('eip155', 'bip122');
