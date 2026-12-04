/**
 * Records the exchanges' public candles (no key needed), ONCE: a few hours of BTC and NEAR, a coin
 * with no market (to see it left out) and, on HTX, three UTC days built from 4-hour candles.
 * Run manually: `pnpm --filter @defigents/exchanges record-candles`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cexAssetId, type CandleRequest, type ExchangeId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import {
  BinanceExchangeCandles,
  BybitExchangeCandles,
  HtxExchangeCandles,
  OkxExchangeCandles,
  type ExchangeCandles,
} from '../src/index.ts';

const HOUR = 3_600_000;
const COUNT = 6;
const from = new Date(Math.floor(Date.now() / HOUR) * HOUR - (COUNT - 1) * HOUR);
const request = (exchange: ExchangeId): CandleRequest => ({
  assets: ['BTC', 'NEAR', 'NOPE'].map((s) => ({ asset: cexAssetId(exchange, s), symbol: s })),
  interval: '1h',
  from,
  count: COUNT,
});

const providers: [ExchangeId, (http: HttpClient) => ExchangeCandles][] = [
  ['htx', (http) => new HtxExchangeCandles({ http })],
  ['binance', (http) => new BinanceExchangeCandles({ http })],
  ['bybit', (http) => new BybitExchangeCandles({ http })],
  ['okx', (http) => new OkxExchangeCandles({ http })],
];
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
for (const [exchange, create] of providers) {
  const recorder = recordingFetch([]);
  const provider = create(new HttpClient(new ProviderGate(exchange, DEFAULT_GATE_POLICY), { fetch: recorder.fetch }));
  const answer = await provider.getCandles(request(exchange));
  if (exchange === 'htx') {
    const days = await provider.getCandles({
      assets: [{ asset: cexAssetId('htx', 'BTC'), symbol: 'BTC' }],
      interval: '1d',
      from: new Date(from.getTime() - 3 * 86_400_000),
      count: 3,
    });
    console.warn(`htx days: ${String(days.get(cexAssetId('htx', 'BTC'))?.length ?? 0)}`);
  }
  const read = [...answer].map(([asset, candles]) => [asset, String(candles.length)].join(' '));
  console.warn(`${exchange}: ${read.join(', ')}`);
  writeFileSync(resolve(dir, `${exchange}-candles.json`), `${preciseJson(recorder.exchanges, 2)}\n`);
}
writeFileSync(resolve(dir, 'candles-request.json'), `${JSON.stringify({ from: from.toISOString(), count: COUNT })}\n`);
