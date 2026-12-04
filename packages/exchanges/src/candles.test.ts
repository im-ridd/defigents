import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cexAssetId, decimal, type CandleRequest, type ExchangeId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeCandleProviderContract,
  jsonResponse,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import {
  BinanceExchangeCandles,
  BybitExchangeCandles,
  HtxExchangeCandles,
  OkxExchangeCandles,
  utcDays,
  type ExchangeCandles,
} from './candles.ts';

const fixtures = (exchange: ExchangeId): RecordedExchange[] =>
  JSON.parse(
    readFileSync(resolve(import.meta.dirname, `../fixtures/${exchange}-candles.json`), 'utf8'),
  ) as RecordedExchange[];
const recorded = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/candles-request.json'), 'utf8')) as {
  from: string;
  count: number;
};
const FROM = new Date(recorded.from);

const http = (fetch: FetchFn, clock: Clock = new ManualClock()) =>
  new HttpClient(new ProviderGate('exchange', DEFAULT_GATE_POLICY, { clock }), { fetch });
const request = (exchange: ExchangeId, symbols = ['BTC', 'NEAR', 'NOPE']): CandleRequest => ({
  assets: symbols.map((s) => ({ asset: cexAssetId(exchange, s), symbol: s })),
  interval: '1h',
  from: FROM,
  count: recorded.count,
});

const CASES: [ExchangeId, (fetch: FetchFn) => ExchangeCandles][] = [
  ['htx', (fetch) => new HtxExchangeCandles({ http: http(fetch) })],
  ['binance', (fetch) => new BinanceExchangeCandles({ http: http(fetch) })],
  ['bybit', (fetch) => new BybitExchangeCandles({ http: http(fetch) })],
  ['okx', (fetch) => new OkxExchangeCandles({ http: http(fetch) })],
];

for (const [exchange, create] of CASES) {
  describeCandleProviderContract(`${exchange} candles`, {
    create,
    fixtures: fixtures(exchange),
    request: request(exchange),
    // Coins held on another exchange are that exchange's.
    unsupported: { asset: cexAssetId(exchange === 'htx' ? 'okx' : 'htx', 'BTC'), symbol: 'BTC' },
  });
}

describe('exchange candles', () => {
  it.each(CASES)(
    '%s: the hours of each coin with a USDT market; a coin without one is left out',
    async (exchange, create) => {
      const answer = await create(replayFetch(fixtures(exchange))).getCandles(request(exchange));
      expect([...answer.keys()]).toEqual([cexAssetId(exchange, 'BTC'), cexAssetId(exchange, 'NEAR')]);
      const btc = answer.get(cexAssetId(exchange, 'BTC')) ?? [];
      expect(btc).toHaveLength(recorded.count);
      expect(btc[0]?.start.toISOString()).toBe(FROM.toISOString());
      expect(Number(btc[0]?.close)).toBeGreaterThan(1000);
    },
  );

  it('never asks for USDT, the quote of every market', () => {
    const provider = new HtxExchangeCandles({ http: http(() => Promise.reject(new Error('no call'))) });
    expect(provider.supports({ asset: cexAssetId('htx', 'USDT'), symbol: 'USDT' })).toBe(false);
  });

  it('HTX: UTC days built from its 4-hour candles (its own days start at midnight in UTC+8)', async () => {
    const provider = new HtxExchangeCandles({ http: http(replayFetch(fixtures('htx'))) });
    const answer = await provider.getCandles({
      assets: [{ asset: cexAssetId('htx', 'BTC'), symbol: 'BTC' }],
      interval: '1d',
      from: new Date(FROM.getTime() - 3 * 86_400_000),
      count: 3,
    });
    const days = answer.get(cexAssetId('htx', 'BTC')) ?? [];
    expect(days.length).toBeGreaterThan(0);
    for (const day of days) expect(day.start.getTime() % 86_400_000).toBe(0);
  });

  it('OKX: pages back with `after` until the first hour wanted', async () => {
    const urls: string[] = [];
    const HOUR = 3_600_000;
    const end = Date.UTC(2026, 11, 4, 12);
    const fetch: FetchFn = (url) => {
      urls.push(url);
      const after = new URL(url).searchParams.get('after');
      const newest = after === null ? end : Number(after) - HOUR;
      const rows = [0, 1, 2].map((i) => [String(newest - i * HOUR), '2', '3', '1', '2', '0', '0', '0', '1']);
      return Promise.resolve(jsonResponse(200, { code: '0', msg: '', data: rows }));
    };
    const provider = new OkxExchangeCandles({ http: http(fetch), pageSize: 3 });
    const answer = await provider.getCandles({
      assets: [{ asset: cexAssetId('okx', 'BTC'), symbol: 'BTC' }],
      interval: '1h',
      from: new Date(end - 5 * HOUR),
      count: 6,
    });
    expect(answer.get(cexAssetId('okx', 'BTC'))).toHaveLength(6);
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1] ?? '').searchParams.get('after')).toBe(String(end - 2 * HOUR));
  });
});

describe('utcDays', () => {
  const part = (iso: string, open: string, high: string, low: string, close: string) => ({
    start: new Date(iso),
    open: decimal(open),
    high: decimal(high),
    low: decimal(low),
    close: decimal(close),
  });

  it('opens at the first part, closes at the last, with the highest high and the lowest low', () => {
    const parts = ['00', '04', '08', '12', '16', '20'].map((h, i) =>
      part(`2026-12-03T${h}:00:00Z`, String(10 + i), String(20 + i), String(5 - i), String(11 + i)),
    );
    expect(utcDays([...parts, part('2026-12-04T00:00:00Z', '17', '18', '16', '17.5')])).toEqual([
      { start: new Date('2026-12-03T00:00:00Z'), open: '10', high: '25', low: '0', close: '16' },
      { start: new Date('2026-12-04T00:00:00Z'), open: '17', high: '18', low: '16', close: '17.5' },
    ]);
  });

  it('drops the oldest day when its first hours are missing', () => {
    const days = utcDays([
      part('2026-12-03T20:00:00Z', '1', '2', '1', '2'),
      part('2026-12-04T00:00:00Z', '2', '3', '1', '2'),
    ]);
    expect(days.map((d) => d.start.toISOString())).toEqual(['2026-12-04T00:00:00.000Z']);
  });
});
