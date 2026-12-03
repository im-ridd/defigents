-- Cosmos Hub and THORChain (block 1b-4, ADR 0024): CAIP-2 `cosmos:<chain-id>`, coins by SLIP-44
-- type. Their coins are described here: providers give no logo for native coins.
INSERT INTO chains (id, name, family) VALUES
  ('cosmos:cosmoshub-4', 'Cosmos Hub', 'cosmos'),
  ('cosmos:thorchain-1', 'THORChain', 'cosmos')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO assets (id, chain_id, symbol, name, decimals, logo_url, spam, source) VALUES
  ('cosmos:cosmoshub-4/slip44:118', 'cosmos:cosmoshub-4', 'ATOM', 'Cosmos Hub', 6,
   'https://coin-images.coingecko.com/coins/images/1481/large/cosmos_hub.png', false, 'cosmos'),
  ('cosmos:thorchain-1/slip44:931', 'cosmos:thorchain-1', 'RUNE', 'THORChain', 8,
   'https://coin-images.coingecko.com/coins/images/6595/large/THORChain_RUNE_Token.png', false, 'cosmos')
ON CONFLICT (id) DO NOTHING;
