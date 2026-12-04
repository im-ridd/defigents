/**
 * Records CoinGecko's `/coins/markets` by symbol ONCE, for the names and logos of the coins held on
 * an exchange (Fase 8a): NEAR, ZEC and a ticker no coin has. Answers are cut to the fields read.
 * Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:tickers` (key from the root .env).
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { CoinGeckoTickers } from '../src/index.ts';

const key = process.env.COINGECKO_DEMO_API_KEY;
if (!key) throw new Error('COINGECKO_DEMO_API_KEY missing from the .env file');
const recorder = recordingFetch([key]);
const tickers = new CoinGeckoTickers({
  apiKey: key,
  http: new HttpClient(new ProviderGate('coingecko', DEFAULT_GATE_POLICY), { fetch: recorder.fetch }),
});
const found = await tickers.describe([
  { symbol: 'NEAR', usd: decimal('3.24') },
  { symbol: 'ZEC', usd: decimal('903') },
  { symbol: 'NOPEX', usd: decimal('1') },
]);
console.warn(`described: ${found.map((f) => f.name).join(', ')}`);
const FIELDS = ['id', 'symbol', 'name', 'image', 'current_price'];
const cut = recorder.exchanges.map((e) => ({
  ...e,
  response: {
    ...e.response,
    body: Array.isArray(e.response.body)
      ? e.response.body.map((row: Record<string, unknown>) =>
          Object.fromEntries(Object.entries(row).filter(([k]) => FIELDS.includes(k))),
        )
      : e.response.body,
  },
}));
writeFileSync(resolve(import.meta.dirname, '../fixtures/coingecko-tickers.json'), `${preciseJson(cut, 2)}\n`);
