-- Dogecoin (block 1b-3, ADR 0023): same bip122 family as Bitcoin, CAIP-2 id from the first 32 hex
-- characters of its genesis block hash. Its coin (SLIP-44 3) is described here: providers give no
-- logo for native coins.
INSERT INTO chains (id, name, family) VALUES
  ('bip122:1a91e3dace36e2be3bf030a65679fe82', 'Dogecoin', 'bitcoin')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('bip122:1a91e3dace36e2be3bf030a65679fe82/slip44:3', 'bip122:1a91e3dace36e2be3bf030a65679fe82', 'DOGE',
   'Dogecoin', 8, 'https://coin-images.coingecko.com/coins/images/5/large/dogecoin.png', false, 'blockcypher')
ON CONFLICT (id) DO NOTHING;
