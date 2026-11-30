/**
 * Records the fixtures of the contract tests, calling DefiLlama and CoinGecko ONCE.
 * Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures` (keys from the root .env).
 * Keys become `test-key`; CoinGecko answers are reduced to the fields the adapter reads.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { EVM_CHAINS } from '@defigents/evm';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { CoinGeckoPrices, DefiLlamaPrices, JupiterPrices } from '../src/index.ts';
import { PRICE_ASSETS, SOLANA_PRICE_ASSETS } from '../src/test-assets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${JSON.stringify(data, null, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

const llama = recordingFetch([]);
const llamaReport = await new DefiLlamaPrices({
  http: new HttpClient(new ProviderGate('defillama', DEFAULT_GATE_POLICY), { fetch: llama.fetch }),
}).getPrices({ assets: PRICE_ASSETS });
console.warn(`defillama: prezzi ${llamaReport.prices.length} su ${PRICE_ASSETS.length}`);
save('defillama.json', llama.exchanges);

const key = process.env.COINGECKO_DEMO_API_KEY;
if (!key) throw new Error('COINGECKO_DEMO_API_KEY mancante nel file .env');
const gecko = recordingFetch([key]);
const geckoReport = await new CoinGeckoPrices({
  apiKey: key,
  http: new HttpClient(new ProviderGate('coingecko', { ...DEFAULT_GATE_POLICY, minIntervalMs: 2100 }), {
    fetch: gecko.fetch,
  }),
}).getPrices({ assets: PRICE_ASSETS });
console.warn(`coingecko: prezzi ${geckoReport.prices.length}, metadati ${geckoReport.assets.length}`);

type Json = Record<string, unknown>;
const known = new Set(EVM_CHAINS.map((c) => c.evmId));
function reduce(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body;
  if (exchange.request.url.includes('/asset_platforms') && Array.isArray(body)) {
    const kept = (body as Json[]).filter((p) => known.has(p.chain_identifier as number));
    return { ...exchange, response: { ...exchange.response, body: kept } };
  }
  if (exchange.request.url.includes('/contract/') && exchange.response.status === 200) {
    const coin = body as Json;
    const market = coin.market_data as Json | undefined;
    const usd = (market?.current_price as Json | undefined)?.usd;
    const slim = {
      symbol: coin.symbol,
      name: coin.name,
      image: coin.image,
      detail_platforms: coin.detail_platforms,
      market_data: { current_price: { usd } },
    };
    return { ...exchange, response: { ...exchange.response, body: slim } };
  }
  return exchange;
}
save('coingecko.json', gecko.exchanges.map(reduce));

const jupiter = recordingFetch([]);
const jupiterReport = await new JupiterPrices({
  http: new HttpClient(new ProviderGate('jupiter', DEFAULT_GATE_POLICY), { fetch: jupiter.fetch }),
}).getPrices({ assets: SOLANA_PRICE_ASSETS });
console.warn(`jupiter: prezzi ${jupiterReport.prices.length}, metadati ${jupiterReport.assets.length}`);
save('jupiter.json', jupiter.exchanges);
