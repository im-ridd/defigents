-- Litecoin (block 1b-9, ADR 0029): same bip122 family as Bitcoin, CAIP-2 id from the first 32 hex
-- characters of its genesis block hash. Its coin (SLIP-44 2) is described here: providers give no
-- logo for native coins.
INSERT INTO chains (id, name, family) VALUES
  ('bip122:12a765e31ffd4059bada1e25190f6e98', 'Litecoin', 'bitcoin')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('bip122:12a765e31ffd4059bada1e25190f6e98/slip44:2', 'bip122:12a765e31ffd4059bada1e25190f6e98', 'LTC',
   'Litecoin', 8, 'https://coin-images.coingecko.com/coins/images/2/large/litecoin.png', false, 'litecoinspace')
ON CONFLICT (id) DO NOTHING;
