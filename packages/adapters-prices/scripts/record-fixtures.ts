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
const MARKET_FIELDS = new Set(['id', 'symbol', 'name', 'image', 'current_price']);
const known = new Set(EVM_CHAINS.map((c) => c.evmId));
const asked = new Set(gecko.exchanges.flatMap((e) => new URL(e.request.url).searchParams.get('ids')?.split(',') ?? []));

/** Our networks, the coins the adapter asked for (the list has 20,000) and the fields it reads of them. */
function reduceRows(url: string, rows: readonly Json[]): Json[] {
  if (url.includes('/asset_platforms')) return rows.filter((p) => known.has(p.chain_identifier as number));
  if (url.includes('/coins/list')) return rows.filter((c) => asked.has(c.id as string));
  return rows.map((coin) => Object.fromEntries(Object.entries(coin).filter(([field]) => MARKET_FIELDS.has(field))));
}

function reduce(exchange: RecordedExchange): RecordedExchange {
  const { body } = exchange.response;
  if (!Array.isArray(body)) return exchange;
  return {
    ...exchange,
    response: { ...exchange.response, body: reduceRows(exchange.request.url, body as Json[]) },
  };
}
save('coingecko.json', gecko.exchanges.map(reduce));

const jupiter = recordingFetch([]);
const jupiterReport = await new JupiterPrices({
  http: new HttpClient(new ProviderGate('jupiter', DEFAULT_GATE_POLICY), { fetch: jupiter.fetch }),
}).getPrices({ assets: SOLANA_PRICE_ASSETS });
console.warn(`jupiter: prezzi ${jupiterReport.prices.length}, metadati ${jupiterReport.assets.length}`);
save('jupiter.json', jupiter.exchanges);
