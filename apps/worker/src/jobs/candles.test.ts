import { decimal, type AssetId, type Candle, type CandleProvider, type CandleRequest } from '@defigents/core';
import type { CandleRecord } from '@defigents/db';
import { describe, expect, it } from 'vitest';
import type { CandleStore, PricedChartAsset } from '../candle-store.ts';
import { believable, plan, refreshCandles } from './candles.ts';

const ETH = 'eip155:1/slip44:60' as AssetId;
const FAKE_ETH = 'eip155:56/erc20:0x00000000000000000000000000000000000000ee' as AssetId;
const USDC = 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as AssetId;
const NOW = new Date('2026-12-03T10:30:00Z');
const HOUR = 3_600_000;

const priced = (asset: AssetId, symbol: string, usd: string): PricedChartAsset => ({
  asset,
  symbol,
  priceUsd: decimal(usd),
});

const candle = (start: number, close: string): Candle => ({
  start: new Date(start),
  open: decimal(close),
  high: decimal(close),
  low: decimal(close),
  close: decimal(close),
});

/** A provider answering `close` for the assets whose symbol it knows, recording every request. */
function provider(id: string, symbols: readonly string[], close: string, fail = false) {
  const requests: CandleRequest[] = [];
  const p: CandleProvider = {
    id,
    maxCandles: 500,
    supports: (a) => symbols.includes(a.symbol ?? ''),
    getCandles: (request) => {
      requests.push(request);
      if (fail) return Promise.reject(new Error('down'));
      return Promise.resolve(new Map(request.assets.map((a) => [a.asset, [candle(request.from.getTime(), close)]])));
    },
  };
  return { provider: p, requests };
}

function memoryStore(assets: PricedChartAsset[], newest = new Map<AssetId, Date>()) {
  const saved: { source: string; candles: readonly CandleRecord[] }[] = [];
  const store: CandleStore = {
    chartAssets: () => Promise.resolve(assets),
    newestCandles: () => Promise.resolve(newest),
    saveCandles: (source, candles) => {
      saved.push({ source, candles });
      return Promise.resolve(candles.length);
    },
  };
  return { store, saved };
}

describe('candle plan', () => {
  it('reads a month of hours for a new asset, and only what is new for the others', () => {
    const windows = plan(
      [priced(ETH, 'ETH', '3000'), priced(USDC, 'USDC', '1')],
      new Map([[USDC, new Date('2026-12-03T07:00:00Z')]]),
      '1h',
      NOW,
    );
    expect(windows.map((w) => [w.assets.map((a) => a.asset), w.from.toISOString(), w.count])).toEqual([
      [[ETH], new Date(Date.parse('2026-12-03T10:00:00Z') - 749 * HOUR).toISOString(), 750],
      // From the newest stored candle, which may still have been open, up to the current hour.
      [[USDC], '2026-12-03T07:00:00.000Z', 4],
    ]);
  });
});

describe('refreshCandles', () => {
  it('takes real candles from the exchange first and the rest from the price feed', async () => {
    const exchange = provider('exchange', ['ETH'], '3010');
    const feed = provider('feed', ['ETH', 'USDC'], '1');
    const { store, saved } = memoryStore([priced(ETH, 'ETH', '3000'), priced(USDC, 'USDC', '1')]);
    await refreshCandles({ store, providers: [exchange.provider, feed.provider], now: () => NOW });
    expect(saved.map((s) => [s.source, s.candles.map((c) => [c.assetId, c.interval])])).toEqual([
      ['exchange', [[ETH, '1h']]],
      ['feed', [[USDC, '1h']]],
      ['exchange', [[ETH, '1d']]],
      ['feed', [[USDC, '1d']]],
    ]);
    // The feed's limit: the newest 500 days of the first read of days.
    const days = feed.requests.find((r) => r.interval === '1d');
    expect(days?.count).toBe(500);
    expect(days?.from.toISOString()).toBe(
      new Date(Date.parse('2026-12-03T00:00:00Z') - 499 * 86_400_000).toISOString(),
    );
  });

  it("refuses an exchange's candles far from the asset's price, and moves on when a provider fails", async () => {
    const exchange = provider('exchange', ['ETH'], '3010');
    const broken = provider('broken', ['ETH'], '3000', true);
    const feed = provider('feed', ['ETH'], '0.02');
    // A token named ETH that costs two cents is not Ether.
    const { store, saved } = memoryStore([priced(FAKE_ETH, 'ETH', '0.02')]);
    await refreshCandles({ store, providers: [exchange.provider, broken.provider, feed.provider], now: () => NOW });
    expect(saved.map((s) => s.source)).toEqual(['feed', 'feed']);
    expect(broken.requests).toHaveLength(2);
  });
});

describe('believable', () => {
  it('accepts candles a few percent off our price, refuses a lookalike priced like something else', () => {
    expect(believable([candle(0, '0.31')], decimal('0.336'))).toBe(true);
    expect(believable([candle(0, '3010')], decimal('0.02'))).toBe(false);
    expect(believable([candle(0, '0.7')], decimal('1'))).toBe(false);
    expect(believable([], decimal('1'))).toBe(false);
  });
});
