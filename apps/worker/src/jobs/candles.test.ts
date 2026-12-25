import {
  decimal,
  type AssetId,
  type Candle,
  type CandleProvider,
  type CandleRequest,
  type DecimalString,
} from '@defigents/core';
import { BINANCE_GATE, BinanceCandles } from '@defigents/adapters-prices';
import type { CandleRecord } from '@defigents/db';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  /** The oldest daily candle per asset, moved back by what is saved. */
  const oldest = new Map<AssetId, { start: Date; open: DecimalString }>();
  const store: CandleStore = {
    chartAssets: () => Promise.resolve(assets),
    newestCandles: () => Promise.resolve(newest),
    oldestCandles: (ids) => Promise.resolve(new Map([...oldest].filter(([id]) => ids.includes(id)))),
    saveCandles: (source, candles) => {
      saved.push({ source, candles });
      for (const c of candles) {
        const known = oldest.get(c.assetId as AssetId);
        if (c.interval === '1d' && (!known || c.start < known.start)) {
          oldest.set(c.assetId as AssetId, { start: c.start, open: decimal(c.open) });
        }
      }
      return Promise.resolve(candles.length);
    },
  };
  return { store, saved, oldest };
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

describe('candle plan, per asset', () => {
  it('reads each known asset from its own newest candle: a coin no longer traded drags nobody back', () => {
    const windows = plan(
      [priced(ETH, 'ETH', '3000'), priced(USDC, 'USDC', '1')],
      new Map([
        [ETH, new Date('2026-12-03T09:00:00Z')],
        [USDC, new Date('2026-11-01T00:00:00Z')],
      ]),
      '1h',
      NOW,
    );
    const eth = windows.find((w) => w.assets.some((a) => a.asset === ETH));
    expect(eth).toMatchObject({ from: new Date('2026-12-03T09:00:00Z'), count: 2 });
  });

  it('follows only the markets with a recent candle in the every-minute refresh, nothing new', () => {
    const windows = plan(
      [priced(ETH, 'ETH', '3000'), priced(USDC, 'USDC', '1'), priced(FAKE_ETH, 'ETH', '0.02')],
      new Map([
        [ETH, new Date('2026-12-03T09:00:00Z')],
        [USDC, new Date('2026-11-01T00:00:00Z')],
      ]),
      '1h',
      NOW,
      true,
    );
    expect(windows.map((w) => w.assets.map((a) => a.asset))).toEqual([[ETH]]);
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

describe('the every-minute round on Binance', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** An answer from the server takes about this long (measured 2026-12-25). */
  const ANSWER_MS = 250;
  const TICKERS = Array.from({ length: 150 }, (_, i) => `COIN${String(i)}`);

  /** Binance behind the gate the worker uses, answering after a while; every call's time is kept. */
  function slowBinance() {
    const calls: number[] = [];
    const http = new HttpClient(new ProviderGate('binance', { ...DEFAULT_GATE_POLICY, ...BINANCE_GATE }), {
      fetch: async (url) => {
        calls.push(Date.now());
        await new Promise((resolve) => {
          setTimeout(resolve, ANSWER_MS);
        });
        const body = url.includes('/ticker/price')
          ? TICKERS.map((t) => ({ symbol: `${t}USDT`, price: '2' }))
          : [[Date.now(), '2', '2', '2', '2', '1']];
        return new Response(JSON.stringify(body), { status: 200 });
      },
    });
    return { provider: new BinanceCandles({ http }), calls };
  }

  const markets = () =>
    memoryStore(
      TICKERS.map((t, i) => priced(`eip155:1/erc20:0x${i.toString(16).padStart(40, '0')}` as AssetId, t, '2')),
      new Map(TICKERS.map((_, i) => [`eip155:1/erc20:0x${i.toString(16).padStart(40, '0')}` as AssetId, NOW])),
    ).store;

  it.each([
    { when: 'alone', rounds: 1, within: 20_000 },
    { when: 'while the full refresh reads the same markets', rounds: 2, within: 35_000 },
  ])('ends well within its minute with 150 markets, $when', async ({ rounds, within }) => {
    const { provider: binance, calls } = slowBinance();
    const ends = Array.from({ length: rounds }, async () => {
      const saved = await refreshCandles({ store: markets(), providers: [binance], live: true });
      return { saved, ms: Date.now() - NOW.getTime() };
    });
    await vi.runAllTimersAsync();
    for (const { saved, ms } of await Promise.all(ends)) {
      expect(saved).toBe(300);
      expect(ms).toBeLessThan(within);
    }
    // Two weight a call: never more than half of the 6000 a minute that Binance allows.
    const busiest = Math.max(...calls.map((from) => calls.filter((t) => t >= from && t < from + 60_000).length));
    expect(busiest * 2).toBeLessThan(3000);
  });
});

describe('older daily candles', () => {
  it('reads a window before the oldest day stored, until no provider has older ones', async () => {
    const DAY = 86_400_000;
    const first = new Date('2025-07-22T00:00:00Z');
    // Knows days from 2024-01-01 on, answering the window asked from that day.
    let since = new Date('2024-01-01T00:00:00Z').getTime();
    const requests: CandleRequest[] = [];
    const feed: CandleProvider = {
      id: 'feed',
      maxCandles: 500,
      supports: () => true,
      getCandles: (request) => {
        requests.push(request);
        if (request.interval === '1h') return Promise.resolve(new Map());
        const start = Math.max(request.from.getTime(), since);
        const days = Array.from({ length: request.count }, (_, i) => start + i * DAY).filter(
          (t) => t >= since && t < request.from.getTime() + request.count * DAY,
        );
        return Promise.resolve(new Map(request.assets.map((a) => [a.asset, days.map((t) => candle(t, '3000'))])));
      },
    };
    const { store, oldest } = memoryStore([priced(ETH, 'ETH', '3000')], new Map([[ETH, NOW]]));
    oldest.set(ETH, { start: first, open: decimal('3000') });
    const older = new Set<AssetId>();
    await refreshCandles({ store, providers: [feed], now: () => NOW, older });
    // The newest 500 days of the window before 2025-07-22.
    expect(oldest.get(ETH)?.start.toISOString()).toBe(new Date(first.getTime() - 500 * DAY).toISOString());
    expect(older.has(ETH)).toBe(false);
    await refreshCandles({ store, providers: [feed], now: () => NOW, older });
    expect(oldest.get(ETH)?.start.toISOString()).toBe('2024-01-01T00:00:00.000Z');
    // Nothing older: the start of the history is reached, and not asked again.
    since = Number.MAX_SAFE_INTEGER;
    await refreshCandles({ store, providers: [feed], now: () => NOW, older });
    expect(older.has(ETH)).toBe(true);
    const asked = requests.length;
    await refreshCandles({ store, providers: [feed], now: () => NOW, older });
    expect(requests.filter((r) => r.interval === '1d')).toHaveLength(
      requests.slice(0, asked).filter((r) => r.interval === '1d').length + 1,
    );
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
