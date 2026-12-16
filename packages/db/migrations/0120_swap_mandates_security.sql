-- Agents 3-8a (ADR 0042): swaps.
--
-- The signer reads a swap mandate's own columns, like those of an order mandate, before it signs a
-- swap or an approval. It also values each swap in USD against the platform's caps, from the prices
-- the worker keeps: it reads the newest price of an asset and the asset's decimals and spam flag,
-- column by column, and writes neither (global reference data, ADR 0008).
GRANT SELECT (sell_asset, buy_asset, max_sell, min_buy) ON trade_mandates TO defigents_signer;
--> statement-breakpoint
GRANT SELECT (asset_id, usd, ts) ON latest_prices TO defigents_signer;
--> statement-breakpoint
GRANT SELECT (id, decimals, spam) ON assets TO defigents_signer;
