/**
 * Records the candle fixtures (no key needed): the requests of `CANDLE_REQUEST` through Binance and
 * DefiLlama, and TON's stale market on Binance. Run manually:
 * `pnpm --filter @defigents/adapters-prices record-fixtures:candles`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch } from '@defigents/providers/testing';
import { BinanceCandles, DefiLlamaCandles } from '../src/index.ts';
import { CANDLE_REQUEST, STALE_CANDLE_REQUEST } from '../src/test-assets.ts';

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });

async function record(file: string, run: (http: HttpClient) => Promise<unknown>): Promise<void> {
  const recorder = recordingFetch([]);
  const http = new HttpClient(new ProviderGate(file, DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    timeoutMs: 30_000,
  });
  await run(http);
  writeFileSync(resolve(dir, `${file}.json`), `${JSON.stringify(recorder.exchanges, null, 2)}\n`);
  console.warn(`saved fixtures/${file}.json (${String(recorder.exchanges.length)} requests)`);
}

await record('binance-candles', async (http) => {
  const binance = new BinanceCandles({ http });
  await binance.getCandles(CANDLE_REQUEST);
  await binance.getCandles(STALE_CANDLE_REQUEST);
});
await record('defillama-candles', (http) => new DefiLlamaCandles({ http }).getCandles(CANDLE_REQUEST));
