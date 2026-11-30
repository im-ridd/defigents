-- TON (block 1b, ADR 0011). TON has no CAIP namespace: `ton:-239` is the global id of the mainnet,
-- the same one TON Connect uses.
INSERT INTO chains (id, name, family) VALUES
  ('ton:-239', 'TON', 'ton')
ON CONFLICT (id) DO NOTHING;
