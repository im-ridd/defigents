-- Cronos (block 1b-2, ADR 0030): an EVM chain without Alchemy; its coin CRO (SLIP-44 394) is
-- described here so it has a logo before the first price round.
INSERT INTO chains (id, name, family) VALUES ('eip155:25', 'Cronos', 'evm')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('eip155:25/slip44:394', 'eip155:25', 'CRO', 'Cronos', 18,
   'https://coin-images.coingecko.com/coins/images/7310/large/cro_token_logo.png', false, 'cronos-explorer')
ON CONFLICT (id) DO NOTHING;
