-- Bitcoin and Tron (block 1b). CAIP-2 ids from the ChainAgnostic namespaces: bip122 (first 32 hex
-- characters of the genesis block hash) and tron (last 4 bytes of the genesis hash, in decimal).
INSERT INTO chains (id, name, family) VALUES
  ('bip122:000000000019d6689c085ae165831e93', 'Bitcoin', 'bitcoin'),
  ('tron:728126428', 'Tron', 'tron')
ON CONFLICT (id) DO NOTHING;
