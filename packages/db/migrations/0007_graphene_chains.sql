-- Steem and Hive (block 1b). CAIP-2 ids per ADR 0003: family name plus the first 32 characters of the
-- chain id read from condenser_api.get_config on 2026-11-30 (see packages/graphene/src/chains.ts).
INSERT INTO chains (id, name, family) VALUES
  ('steem:00000000000000000000000000000000', 'Steem', 'graphene'),
  ('hive:beeab0de000000000000000000000000', 'Hive', 'graphene')
ON CONFLICT (id) DO NOTHING;
