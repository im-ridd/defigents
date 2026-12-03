-- Holdings entered by hand (ADR 0022): Monero's chain and coin, so its prices, snapshots and the
-- workspace's manual wallet ("manual" namespace) have the rows they refer to.
INSERT INTO chains (id, name, family) VALUES
  ('monero:418015bb9ae982a1975da7d79277c270', 'Monero', 'monero')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('monero:418015bb9ae982a1975da7d79277c270/slip44:128', 'monero:418015bb9ae982a1975da7d79277c270', 'XMR', 'Monero',
   12, 'https://coin-images.coingecko.com/coins/images/69/large/monero_logo.png', false, 'manual')
ON CONFLICT (id) DO NOTHING;
