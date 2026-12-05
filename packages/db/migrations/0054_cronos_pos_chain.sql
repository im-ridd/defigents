-- Cronos POS Chain, formerly Crypto.org Chain (ADR 0024, update of 2026-12-05): a Cosmos SDK
-- chain with `cro1…` accounts. Its coin CRO (SLIP-44 394, 8 decimals) is described here: providers
-- give no logo for native coins.
INSERT INTO chains (id, name, family) VALUES ('cosmos:crypto-org-chain-mainnet-1', 'Cronos POS', 'cosmos')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('cosmos:crypto-org-chain-mainnet-1/slip44:394', 'cosmos:crypto-org-chain-mainnet-1', 'CRO', 'Cronos', 8,
   'https://coin-images.coingecko.com/coins/images/7310/large/cro_token_logo.png', false, 'cosmos')
ON CONFLICT (id) DO NOTHING;
