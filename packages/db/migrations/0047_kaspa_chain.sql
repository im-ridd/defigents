-- Kaspa (block 1b-5, ADR 0025): CAIP-2 has no Kaspa namespace yet, so `kaspa:mainnet`; KAS by its
-- SLIP-44 type (111111), 8 decimals (sompi). Described here: providers give no logo for native coins.
INSERT INTO chains (id, name, family) VALUES
  ('kaspa:mainnet', 'Kaspa', 'kaspa')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('kaspa:mainnet/slip44:111111', 'kaspa:mainnet', 'KAS', 'Kaspa', 8,
   'https://coin-images.coingecko.com/coins/images/25751/large/kaspa-icon-exchanges.png', false, 'kaspa-api')
ON CONFLICT (id) DO NOTHING;
