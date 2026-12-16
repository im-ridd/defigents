-- Gnosis leaves the catalog (2026-12-16): the platform no longer reads it, and the worker skips
-- the wallets' chains that are switched off. Its rows stay, so past snapshots keep their names.
UPDATE chains SET enabled = false WHERE id = 'eip155:100';
